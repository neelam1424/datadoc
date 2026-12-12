-- 10_data_quality_engine.sql

-- Profiling 1:-Completness- Checking how many orders have a misisng or blank customer ID

SELECT
    COUNT(*) AS total_rows,

    COUNT(*) FILTER (
        WHERE customer_id IS NULL
           OR TRIM(customer_id) = ''
    ) AS missing_customer_ids,

    ROUND(
        100.0 * COUNT(*) FILTER (
            WHERE customer_id IS NOT NULL
              AND TRIM(customer_id) <> ''
        ) / NULLIF(COUNT(*), 0),
        2
    ) AS completeness_pct

FROM raw.orders;


-- PROFILE 2: Order ID uniqueness

SELECT
    COUNT(*) AS total_rows,

    COUNT(DISTINCT NULLIF(TRIM(order_id), ''))
        AS unique_nonblank_ids,

    COUNT(*) -
    COUNT(DISTINCT NULLIF(TRIM(order_id), ''))
        AS duplicate_or_missing_excess_rows

FROM raw.orders;


-- PROFILE 3: Order status validity

SELECT
    COALESCE(order_status, '<NULL>') AS order_status,
    COUNT(*) AS occurrences
FROM raw.orders
GROUP BY order_status
ORDER BY occurrences DESC;


-- PROFILE 4: Orders with unknown customer IDs

SELECT
    COUNT(*) AS invalid_customer_references
FROM raw.orders o
LEFT JOIN core.customers c
    ON TRIM(o.customer_id) = c.customer_id
WHERE c.customer_id IS NULL;




--  DATA CONTRACT TABLES
-- A contract names a table; each rule is one row with a type and JSONB parameters.

CREATE TABLE IF NOT EXISTS monitoring.data_contracts (
    contract_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    contract_name TEXT NOT NULL UNIQUE,

    schema_name TEXT NOT NULL,
    table_name TEXT NOT NULL,

    description TEXT,

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


CREATE TABLE IF NOT EXISTS monitoring.contract_rules (
    rule_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    contract_id BIGINT NOT NULL
        REFERENCES monitoring.data_contracts(contract_id),

    rule_name TEXT NOT NULL,

    rule_type TEXT NOT NULL
        CHECK (
            rule_type IN (
                'NOT_NULL',
                'UNIQUE',
                'ACCEPTED_VALUES',
                'FOREIGN_KEY',
                'RANGE'
            )
        ),

    column_name TEXT NOT NULL,

    rule_parameters JSONB NOT NULL DEFAULT '{}'::JSONB,

    severity TEXT NOT NULL DEFAULT 'HIGH'
        CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),

    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    UNIQUE (contract_id, rule_name)
);



--  REGISTER THE CONTRACT AND ITS FIVE RULES

-- NOT_NULL order_id, UNIQUE order_id, NOT_NULL customer_id,
-- ACCEPTED_VALUES order_status, FOREIGN_KEY customer_id -> core.customers.

INSERT INTO monitoring.data_contracts (
    contract_name,
    schema_name,
    table_name,
    description
)
VALUES (
    'olist_raw_orders_contract',
    'raw',
    'orders',
    'Quality expectations for incoming Olist order records'
)
ON CONFLICT (contract_name) DO NOTHING;


INSERT INTO monitoring.contract_rules (
    contract_id,
    rule_name,
    rule_type,
    column_name,
    rule_parameters,
    severity
)
SELECT
    c.contract_id,
    r.rule_name,
    r.rule_type,
    r.column_name,
    r.rule_parameters,
    r.severity
FROM monitoring.data_contracts c
CROSS JOIN (
    VALUES
    (
        'order_id_required',
        'NOT_NULL',
        'order_id',
        '{}'::JSONB,
        'CRITICAL'
    ),
    (
        'order_id_unique',
        'UNIQUE',
        'order_id',
        '{}'::JSONB,
        'CRITICAL'
    ),
    (
        'customer_id_required',
        'NOT_NULL',
        'customer_id',
        '{}'::JSONB,
        'HIGH'
    ),
    (
        'order_status_valid',
        'ACCEPTED_VALUES',
        'order_status',
        '{
            "allowed_values": [
                "delivered",
                "shipped",
                "processing",
                "approved",
                "created",
                "invoiced",
                "canceled",
                "unavailable"
            ]
        }'::JSONB,
        'HIGH'
    ),
    (
        'customer_reference_valid',
        'FOREIGN_KEY',
        'customer_id',
        '{
            "reference_schema": "core",
            "reference_table": "customers",
            "reference_column": "customer_id"
        }'::JSONB,
        'CRITICAL'
    )
) AS r(
    rule_name,
    rule_type,
    column_name,
    rule_parameters,
    severity
)
WHERE c.contract_name = 'olist_raw_orders_contract'
ON CONFLICT (contract_id, rule_name) DO NOTHING;



--  GENERIC RULE EVALUATOR (Heart of the engine)

-- evaluate_contract_rule(rule_id):
--   1. inserts a RUNNING row in monitoring.rule_runs
--   2. builds a WHERE condition for the rule type with format('%I') (dynamic SQL)
--   3. copies every matching row into monitoring.rule_violations
--   4. sets violation_count and status: 0 rows = PASS, otherwise FAIL
-- Supported rule types: NOT_NULL, UNIQUE, ACCEPTED_VALUES, FOREIGN_KEY, RANGE.

CREATE OR REPLACE FUNCTION monitoring.evaluate_contract_rule(
    p_rule_id BIGINT
)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_rule RECORD;
    v_run_id BIGINT;
    v_sql TEXT;
    v_condition TEXT;
    v_violation_count BIGINT;
    v_ref_schema TEXT;
    v_ref_table TEXT;
    v_ref_column TEXT;
    v_allowed_values TEXT[];
    v_min NUMERIC;
    v_max NUMERIC;
BEGIN
    -- 1. Load the registered rule and contract.
    SELECT
        r.rule_id,
        r.rule_name,
        r.rule_type,
        r.column_name,
        r.rule_parameters,
        c.schema_name,
        c.table_name
    INTO v_rule
    FROM monitoring.contract_rules r
    JOIN monitoring.data_contracts c
        ON r.contract_id = c.contract_id
    WHERE r.rule_id = p_rule_id
      AND r.is_active = TRUE
      AND c.is_active = TRUE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Active rule % was not found', p_rule_id;
    END IF;

    -- 2. Confirm that the source table exists.
    IF to_regclass(
        format('%I.%I',
            v_rule.schema_name,
            v_rule.table_name)
    ) IS NULL THEN
        RAISE EXCEPTION
            'Source table %.% does not exist',
            v_rule.schema_name,
            v_rule.table_name;
    END IF;

    -- 3. Confirm that the source column exists.
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = v_rule.schema_name
          AND table_name = v_rule.table_name
          AND column_name = v_rule.column_name
    ) THEN
        RAISE EXCEPTION
            'Column %.%.% does not exist',
            v_rule.schema_name,
            v_rule.table_name,
            v_rule.column_name;
    END IF;

    -- 4. Build the condition for the rule type.
    CASE v_rule.rule_type

        WHEN 'NOT_NULL' THEN
            v_condition := format(
                't.%I IS NULL OR BTRIM(t.%I::TEXT) = ''''',
                v_rule.column_name,
                v_rule.column_name
            );

        WHEN 'UNIQUE' THEN
            -- Build a set of duplicate nonblank values once.
            -- Then match source rows against that set.

            v_condition := format(
                't.%I IS NOT NULL
                AND BTRIM(t.%I::TEXT) <> ''''
                AND BTRIM(t.%I::TEXT) IN (
                    SELECT BTRIM(d.%I::TEXT)
                    FROM %I.%I d
                    WHERE d.%I IS NOT NULL
                    AND BTRIM(d.%I::TEXT) <> ''''
                    GROUP BY BTRIM(d.%I::TEXT)
                    HAVING COUNT(*) > 1
                )',
                v_rule.column_name,
                v_rule.column_name,
                v_rule.column_name,
                v_rule.column_name,
                v_rule.schema_name,
                v_rule.table_name,
                v_rule.column_name,
                v_rule.column_name,
                v_rule.column_name
            );


        WHEN 'ACCEPTED_VALUES' THEN
            SELECT ARRAY_AGG(value)
            INTO v_allowed_values
            FROM jsonb_array_elements_text(
                v_rule.rule_parameters->'allowed_values'
            ) AS x(value);

            IF v_allowed_values IS NULL
               OR CARDINALITY(v_allowed_values) = 0 THEN
                RAISE EXCEPTION
                    'Rule % has no allowed values',
                    v_rule.rule_name;
            END IF;

            v_condition := format(
                't.%I IS NULL
                 OR NOT (t.%I::TEXT = ANY (%L::TEXT[]))',
                v_rule.column_name,
                v_rule.column_name,
                v_allowed_values
            );

        WHEN 'FOREIGN_KEY' THEN
            v_ref_schema :=
                v_rule.rule_parameters->>'reference_schema';
            v_ref_table :=
                v_rule.rule_parameters->>'reference_table';
            v_ref_column :=
                v_rule.rule_parameters->>'reference_column';

            IF v_ref_schema IS NULL
               OR v_ref_table IS NULL
               OR v_ref_column IS NULL THEN
                RAISE EXCEPTION
                    'Rule % has incomplete reference metadata',
                    v_rule.rule_name;
            END IF;

            IF to_regclass(
                format('%I.%I', v_ref_schema, v_ref_table)
            ) IS NULL THEN
                RAISE EXCEPTION
                    'Referenced table %.% does not exist',
                    v_ref_schema,
                    v_ref_table;
            END IF;

            IF NOT EXISTS (
                SELECT 1
                FROM information_schema.columns
                WHERE table_schema = v_ref_schema
                  AND table_name = v_ref_table
                  AND column_name = v_ref_column
            ) THEN
                RAISE EXCEPTION
                    'Referenced column %.%.% does not exist',
                    v_ref_schema,
                    v_ref_table,
                    v_ref_column;
            END IF;

            v_condition := format(
                'NOT EXISTS (
                    SELECT 1
                    FROM %I.%I ref
                    WHERE BTRIM(ref.%I::TEXT) =
                          BTRIM(t.%I::TEXT)
                )',
                v_ref_schema,
                v_ref_table,
                v_ref_column,
                v_rule.column_name
            );

        WHEN 'RANGE' THEN
            IF NOT (
                v_rule.rule_parameters ? 'min'
                AND v_rule.rule_parameters ? 'max'
            ) THEN
                RAISE EXCEPTION
                    'Rule % requires min and max',
                    v_rule.rule_name;
            END IF;

            v_min := (v_rule.rule_parameters->>'min')::NUMERIC;
            v_max := (v_rule.rule_parameters->>'max')::NUMERIC;

            IF v_min > v_max THEN
                RAISE EXCEPTION
                    'Invalid range: min exceeds max';
            END IF;

            v_condition := format(
                't.%I IS NULL
                 OR t.%I::NUMERIC < %L::NUMERIC
                 OR t.%I::NUMERIC > %L::NUMERIC',
                v_rule.column_name,
                v_rule.column_name,
                v_min,
                v_rule.column_name,
                v_max
            );

        ELSE
            RAISE EXCEPTION
                'Unsupported rule type: %',
                v_rule.rule_type;
    END CASE;

    -- 5. Create a monitoring run.
    INSERT INTO monitoring.rule_runs (
        rule_name,
        source_table
    )
    VALUES (
        v_rule.rule_name,
        format('%I.%I',
            v_rule.schema_name,
            v_rule.table_name)
    )
    RETURNING run_id INTO v_run_id;

    -- 6. Insert evidence for violating rows.
    -- ctid identifies a physical row within the table
    -- at this moment; it is not a permanent business key.
    v_sql := format(
        'INSERT INTO monitoring.rule_violations (
            run_id,
            record_key,
            violation_type,
            violation_details
        )
        SELECT
            $1,
            t.ctid::TEXT,
            $2,
            jsonb_build_object(
                ''column'', $3,
                ''value'', t.%I::TEXT
            )
        FROM %I.%I t
        WHERE %s',
        v_rule.column_name,
        v_rule.schema_name,
        v_rule.table_name,
        v_condition
    );

    EXECUTE v_sql
    USING
        v_run_id,
        v_rule.rule_type,
        v_rule.column_name;

    GET DIAGNOSTICS v_violation_count = ROW_COUNT;

    -- 7. Finish the monitoring run.
    UPDATE monitoring.rule_runs
    SET
        completed_at = NOW(),
        violation_count = v_violation_count,
        status = CASE
            WHEN v_violation_count = 0 THEN 'PASS'
            ELSE 'FAIL'
        END
    WHERE run_id = v_run_id;

    RETURN v_run_id;
END;
$$;



--   QUALITY SCORE

-- calculate_contract_score(contract_id) = share of rules whose latest run passed.

CREATE TABLE IF NOT EXISTS monitoring.quality_scores (
    score_id BIGINT GENERATED ALWAYS AS IDENTITY
        PRIMARY KEY,

    contract_id BIGINT NOT NULL
        REFERENCES monitoring.data_contracts(contract_id),

    total_rules BIGINT NOT NULL,
    passed_rules BIGINT NOT NULL,
    failed_rules BIGINT NOT NULL,

    quality_score NUMERIC(5,2) NOT NULL,

    calculated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


CREATE OR REPLACE FUNCTION monitoring.calculate_contract_score(
    p_contract_id BIGINT
)
RETURNS NUMERIC
LANGUAGE plpgsql
AS $$
DECLARE
    v_total BIGINT;
    v_passed BIGINT;
    v_failed BIGINT;
    v_score NUMERIC(5,2);
BEGIN
    -- Only active rules belonging to an active contract.
    -- For each rule, use its latest completed run.
    WITH latest_runs AS (
        SELECT
            r.rule_id,
            r.rule_name,
            (
                SELECT rr.status
                FROM monitoring.rule_runs rr
                WHERE rr.rule_name = r.rule_name
                  AND rr.source_table = format(
                      '%I.%I',
                      c.schema_name,
                      c.table_name
                  )
                  AND rr.status IN ('PASS', 'FAIL')
                ORDER BY rr.run_id DESC
                LIMIT 1
            ) AS latest_status
        FROM monitoring.contract_rules r
        JOIN monitoring.data_contracts c
            ON r.contract_id = c.contract_id
        WHERE c.contract_id = p_contract_id
          AND c.is_active
          AND r.is_active
    )
    SELECT
        COUNT(*) FILTER (
            WHERE latest_status IN ('PASS', 'FAIL')
        ),
        COUNT(*) FILTER (
            WHERE latest_status = 'PASS'
        ),
        COUNT(*) FILTER (
            WHERE latest_status = 'FAIL'
        )
    INTO v_total, v_passed, v_failed
    FROM latest_runs;

    IF v_total = 0 THEN
        RAISE EXCEPTION
            'No completed rule runs for contract %',
            p_contract_id;
    END IF;

    v_score := ROUND(
        100.0 * v_passed / v_total,
        2
    );

    INSERT INTO monitoring.quality_scores (
        contract_id,
        total_rules,
        passed_rules,
        failed_rules,
        quality_score
    )
    VALUES (
        p_contract_id,
        v_total,
        v_passed,
        v_failed,
        v_score
    );

    RETURN v_score;
END;
$$;



-- STEP 6  RUN EVERY RULE OF A CONTRACT

-- run_contract_checks(contract_name) calls evaluate_contract_rule for each active
-- rule, then calculate_contract_score.

CREATE OR REPLACE PROCEDURE monitoring.run_contract_checks(
    p_contract_name TEXT
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_contract_id BIGINT;
    v_rule RECORD;
    v_run_id BIGINT;
    v_score NUMERIC;
BEGIN
    SELECT contract_id
    INTO v_contract_id
    FROM monitoring.data_contracts
    WHERE contract_name = p_contract_name
      AND is_active = TRUE;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Active contract % not found',
            p_contract_name;
    END IF;

    FOR v_rule IN
        SELECT r.rule_id, r.rule_name
        FROM monitoring.contract_rules r
        WHERE r.contract_id = v_contract_id
          AND r.is_active = TRUE
        ORDER BY r.rule_id
    LOOP
        v_run_id :=
            monitoring.evaluate_contract_rule(v_rule.rule_id);

        RAISE NOTICE
            'Executed rule: %, run ID: %',
            v_rule.rule_name,
            v_run_id;
    END LOOP;

    v_score :=
        monitoring.calculate_contract_score(v_contract_id);

    RAISE NOTICE
        'Contract % completed. Quality score: %',
        p_contract_name,
        v_score;
END;
$$;



-- EXAMPLE  run the checks and look at the latest results
CALL monitoring.run_contract_checks(
    'olist_raw_orders_contract'
);


SELECT
    run_id,
    rule_name,
    violation_count,
    status,
    completed_at - started_at AS execution_time
FROM monitoring.rule_runs
ORDER BY run_id DESC
LIMIT 10;
