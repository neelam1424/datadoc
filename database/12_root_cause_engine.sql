


-- INVESTIGATION TABLES


CREATE TABLE IF NOT EXISTS monitoring.investigation_cases (
    case_id BIGINT GENERATED ALWAYS AS IDENTITY
        PRIMARY KEY,

    run_id BIGINT
        REFERENCES monitoring.rule_runs(run_id),

    investigation_type TEXT NOT NULL,

    source_table TEXT NOT NULL,

    status TEXT NOT NULL DEFAULT 'OPEN'
        CHECK (
            status IN (
                'OPEN',
                'INVESTIGATING',
                'COMPLETED',
                'FAILED'
            )
        ),

    root_cause_category TEXT,

    summary TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    completed_at TIMESTAMPTZ
);


CREATE TABLE IF NOT EXISTS monitoring.investigation_hypotheses (
    hypothesis_id BIGINT GENERATED ALWAYS AS IDENTITY
        PRIMARY KEY,

    case_id BIGINT NOT NULL
        REFERENCES monitoring.investigation_cases(case_id),

    hypothesis_code TEXT NOT NULL,

    hypothesis_description TEXT NOT NULL,

    result TEXT NOT NULL DEFAULT 'NOT_TESTED'
        CHECK (
            result IN (
                'NOT_TESTED',
                'SUPPORTED',
                'REFUTED',
                'INCONCLUSIVE'
            )
        ),

    evaluated_at TIMESTAMPTZ,

    UNIQUE (case_id, hypothesis_code)
);


CREATE TABLE IF NOT EXISTS monitoring.investigation_evidence (
    evidence_id BIGINT GENERATED ALWAYS AS IDENTITY
        PRIMARY KEY,

    case_id BIGINT NOT NULL
        REFERENCES monitoring.investigation_cases(case_id),

    hypothesis_id BIGINT
        REFERENCES monitoring.investigation_hypotheses(hypothesis_id),

    evidence_type TEXT NOT NULL,

    source_table TEXT NOT NULL,

    record_key TEXT,

    evidence_data JSONB NOT NULL,

    collected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);



-- HELPER: RECORD ONE HYPOTHESIS AND ITS EVIDENCE


CREATE OR REPLACE FUNCTION monitoring.record_investigation_finding(
    p_case_id BIGINT,
    p_hypothesis_code TEXT,
    p_description TEXT,
    p_result TEXT,
    p_source_table TEXT,
    p_evidence JSONB
)
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_hypothesis_id BIGINT;
BEGIN
    IF p_result NOT IN (
        'SUPPORTED',
        'REFUTED',
        'INCONCLUSIVE',
        'NOT_TESTED'
    ) THEN
        RAISE EXCEPTION
            'Invalid hypothesis result: %',
            p_result;
    END IF;

    INSERT INTO monitoring.investigation_hypotheses (
        case_id,
        hypothesis_code,
        hypothesis_description,
        result,
        evaluated_at
    )
    VALUES (
        p_case_id,
        p_hypothesis_code,
        p_description,
        p_result,
        NOW()
    )
    ON CONFLICT (case_id, hypothesis_code)
    DO UPDATE SET
        hypothesis_description =
            EXCLUDED.hypothesis_description,
        result = EXCLUDED.result,
        evaluated_at = NOW()
    RETURNING hypothesis_id INTO v_hypothesis_id;

    INSERT INTO monitoring.investigation_evidence (
        case_id,
        hypothesis_id,
        evidence_type,
        source_table,
        evidence_data
    )
    VALUES (
        p_case_id,
        v_hypothesis_id,
        'SQL_DIAGNOSTIC',
        p_source_table,
        p_evidence
    );

    RETURN v_hypothesis_id;
END;
$$;



--  DIAGNOSTIC FUNCTIONS (READ-ONLY)

-- Each compares raw and core data and returns the measurements as JSONB.
-- The engine reads these numbers to decide each hypothesis.

CREATE OR REPLACE FUNCTION monitoring.diagnose_duplicate_orders()
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
WITH raw_duplicates AS (
    SELECT
        order_id,
        COUNT(*) AS occurrences
    FROM raw.orders
    WHERE order_id IS NOT NULL
    GROUP BY order_id
    HAVING COUNT(*) > 1
),
core_duplicates AS (
    SELECT
        order_id,
        COUNT(*) AS occurrences
    FROM core.orders
    WHERE order_id IS NOT NULL
    GROUP BY order_id
    HAVING COUNT(*) > 1
)
SELECT jsonb_build_object(
    'diagnostic_type', 'DUPLICATE_ORDERS',

    'raw_duplicate_keys',
        (SELECT COUNT(*) FROM raw_duplicates),

    'raw_excess_rows',
        (SELECT COALESCE(
            SUM(occurrences - 1), 0
         ) FROM raw_duplicates),

    'core_duplicate_keys',
        (SELECT COUNT(*) FROM core_duplicates),

    'source_or_ingestion_origin',
        'INCONCLUSIVE'
);
$$;


CREATE OR REPLACE FUNCTION monitoring.diagnose_missing_customers()
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
WITH invalid_references AS (
    SELECT DISTINCT
        o.customer_id::TEXT AS customer_id
    FROM raw.orders o
    WHERE o.customer_id IS NOT NULL
      AND NOT EXISTS (
          SELECT 1
          FROM core.customers c
          WHERE c.customer_id::TEXT =
                o.customer_id::TEXT
      )
),
classified AS (
    SELECT
        i.customer_id,
        EXISTS (
            SELECT 1
            FROM raw.customers r
            WHERE r.customer_id::TEXT = i.customer_id
        ) AS exists_in_raw
    FROM invalid_references i
)
SELECT jsonb_build_object(
    'diagnostic_type', 'MISSING_CUSTOMERS',

    'invalid_customer_ids',
        (SELECT COUNT(*) FROM classified),

    'missing_in_source',
        (SELECT COUNT(*)
         FROM classified
         WHERE NOT exists_in_raw),

    'present_in_source_missing_in_core',
        (SELECT COUNT(*)
         FROM classified
         WHERE exists_in_raw),

    'sample_customer_ids',
        (SELECT COALESCE(
            jsonb_agg(customer_id), '[]'::JSONB
         )
         FROM (
             SELECT customer_id
             FROM classified
             ORDER BY customer_id
             LIMIT 10
         ) sample)
);
$$;


CREATE OR REPLACE FUNCTION monitoring.diagnose_payment_integrity()
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
WITH raw_orphans AS (
    SELECT p.order_id
    FROM raw.order_payments p
    WHERE p.order_id IS NOT NULL
      AND NOT EXISTS (
          SELECT 1
          FROM raw.orders o
          WHERE o.order_id::TEXT = p.order_id::TEXT
      )
),
core_orders_without_payments AS (
    SELECT o.order_id
    FROM core.orders o
    WHERE NOT EXISTS (
        SELECT 1
        FROM core.order_payments p
        WHERE p.order_id = o.order_id
    )
),
raw_payment_orders_missing_in_core AS (
    SELECT DISTINCT p.order_id
    FROM raw.order_payments p
    WHERE p.order_id IS NOT NULL
      AND EXISTS (
          SELECT 1
          FROM core.orders o
          WHERE o.order_id::TEXT = p.order_id::TEXT
      )
      AND NOT EXISTS (
          SELECT 1
          FROM core.order_payments cp
          WHERE cp.order_id::TEXT = p.order_id::TEXT
      )
)
SELECT jsonb_build_object(
    'diagnostic_type', 'PAYMENT_INTEGRITY',

    'raw_orphan_payment_rows',
        (SELECT COUNT(*) FROM raw_orphans),

    'core_orders_without_payments',
        (SELECT COUNT(*)
         FROM core_orders_without_payments),

    'raw_payment_orders_missing_in_core',
        (SELECT COUNT(*)
         FROM raw_payment_orders_missing_in_core)
);
$$;



--  THE ENGINE: run_investigation(run_id, investigation_type)
-- Types: DUPLICATE_ORDERS (order_id_unique / duplicate_order_id on raw.orders),
-- MISSING_CUSTOMERS (customer_reference_valid / missing_customer_reference on raw.orders),
-- PAYMENT_INTEGRITY (runs on raw.order_payments or core.order_payments).
-- The run must have status FAIL. Returns the new case_id.

CREATE OR REPLACE FUNCTION monitoring.run_investigation(p_run_id bigint, p_investigation_type text)
 RETURNS bigint
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_run RECORD;
    v_case_id BIGINT;
    v_evidence JSONB;
    v_result TEXT;
    v_category TEXT;
BEGIN
    SELECT *
    INTO v_run
    FROM monitoring.rule_runs
    WHERE run_id = p_run_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Rule run % does not exist',
            p_run_id;
    END IF;

    IF v_run.status <> 'FAIL' THEN
        RAISE EXCEPTION
            'Run % must have status FAIL',
            p_run_id;
    END IF;

    -- Prevent investigating an unrelated rule as another type.
    IF NOT (
        (p_investigation_type = 'DUPLICATE_ORDERS'
         AND v_run.rule_name IN (
             'order_id_unique',
             'duplicate_order_id'
         )
         AND v_run.source_table = 'raw.orders')

        OR

        (p_investigation_type = 'MISSING_CUSTOMERS'
         AND v_run.rule_name IN (
             'customer_reference_valid',
             'missing_customer_reference'
         )
         AND v_run.source_table = 'raw.orders')

        OR

        (p_investigation_type = 'PAYMENT_INTEGRITY'
         AND v_run.source_table IN (
             'raw.order_payments',
             'core.order_payments'
         ))
    ) THEN
        RAISE EXCEPTION
            'Investigation type % does not match run % (% / %)',
            p_investigation_type,
            p_run_id,
            v_run.rule_name,
            v_run.source_table;
    END IF;

    INSERT INTO monitoring.investigation_cases (
        run_id,
        investigation_type,
        source_table,
        status
    )
    VALUES (
        p_run_id,
        p_investigation_type,
        v_run.source_table,
        'INVESTIGATING'
    )
    RETURNING case_id INTO v_case_id;

    CASE p_investigation_type

        WHEN 'DUPLICATE_ORDERS' THEN
            v_evidence :=
                monitoring.diagnose_duplicate_orders();

            v_result := CASE
                WHEN (v_evidence->>'raw_duplicate_keys')::BIGINT > 0
                    THEN 'SUPPORTED'
                ELSE 'REFUTED'
            END;

            PERFORM monitoring.record_investigation_finding(
                v_case_id,
                'RAW_DUPLICATES_EXIST',
                'Duplicate order IDs exist in the current raw layer',
                v_result,
                'raw.orders',
                v_evidence
            );

            PERFORM monitoring.record_investigation_finding(
                v_case_id,
                'INGESTION_CAUSED_DUPLICATES',
                'Ingestion introduced duplicate orders',
                'INCONCLUSIVE',
                'raw.orders',
                jsonb_build_object(
                    'reason',
                    'Source-file and ingestion-batch provenance not available',
                    'diagnostic', v_evidence
                )
            );

            v_category := CASE
                WHEN v_result = 'SUPPORTED'
                    THEN 'RAW_DUPLICATE_DETECTED'
                ELSE 'NO_CURRENT_DUPLICATES'
            END;

        WHEN 'MISSING_CUSTOMERS' THEN
            v_evidence :=
                monitoring.diagnose_missing_customers();

            v_result := CASE
                WHEN (v_evidence->>'missing_in_source')::BIGINT > 0
                    THEN 'SUPPORTED'
                ELSE 'REFUTED'
            END;

            PERFORM monitoring.record_investigation_finding(
                v_case_id,
                'SOURCE_CUSTOMERS_MISSING',
                'Some referenced customers are absent from raw customers',
                v_result,
                'raw.customers',
                v_evidence
            );

            v_result := CASE
                WHEN (
                    v_evidence->>
                    'present_in_source_missing_in_core'
                )::BIGINT > 0
                    THEN 'SUPPORTED'
                ELSE 'REFUTED'
            END;

            PERFORM monitoring.record_investigation_finding(
                v_case_id,
                'CORE_CUSTOMERS_MISSING',
                'Referenced customers exist in raw but not in core',
                v_result,
                'core.customers',
                v_evidence
            );

            v_category := CASE
                WHEN (v_evidence->>'invalid_customer_ids')::BIGINT > 0
                    THEN 'CUSTOMER_REFERENCE_FAILURE'
                ELSE 'NO_CURRENT_VIOLATIONS'
            END;

        WHEN 'PAYMENT_INTEGRITY' THEN
            v_evidence :=
                monitoring.diagnose_payment_integrity();

            v_result := CASE
                WHEN (
                    v_evidence->>
                    'raw_orphan_payment_rows'
                )::BIGINT > 0
                    THEN 'SUPPORTED'
                ELSE 'REFUTED'
            END;

            PERFORM monitoring.record_investigation_finding(
                v_case_id,
                'RAW_ORPHAN_PAYMENTS',
                'Raw payment records reference missing raw orders',
                v_result,
                'raw.order_payments',
                v_evidence
            );

            v_result := CASE
                WHEN (
                    v_evidence->>
                    'raw_payment_orders_missing_in_core'
                )::BIGINT > 0
                    THEN 'SUPPORTED'
                ELSE 'REFUTED'
            END;

            PERFORM monitoring.record_investigation_finding(
                v_case_id,
                'CORE_PAYMENT_GAP',
                'Raw payment orders have no corresponding core payments',
                v_result,
                'core.order_payments',
                v_evidence
            );

            v_category := 'PAYMENT_INTEGRITY_INVESTIGATED';

    END CASE;

    UPDATE monitoring.investigation_cases
    SET
        status = 'COMPLETED',
        root_cause_category = v_category,
        summary = format(
            'Completed %s investigation for monitoring run %s. Findings describe current database state.',
            p_investigation_type,
            p_run_id
        ),
        completed_at = NOW()
    WHERE case_id = v_case_id;

    RETURN v_case_id;
END;
$function$;


-- STEP 5  REPORT: get_investigation_report(case_id)

-- Read-only (STABLE). Case + hypotheses + evidence + upstream and downstream lineage.

CREATE OR REPLACE FUNCTION monitoring.get_investigation_report(p_case_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_case RECORD;
    v_hypotheses JSONB;
    v_impact JSONB;
    v_upstream JSONB;
    v_schema TEXT;
    v_object TEXT;
BEGIN
    SELECT *
    INTO v_case
    FROM monitoring.investigation_cases
    WHERE case_id = p_case_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Investigation case % not found',
            p_case_id;
    END IF;

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'hypothesis_code', h.hypothesis_code,
                'description', h.hypothesis_description,
                'result', h.result,
                'evaluated_at', h.evaluated_at,
                'evidence', COALESCE(
                    (
                        SELECT jsonb_agg(
                            jsonb_build_object(
                                'evidence_id', e.evidence_id,
                                'source_table', e.source_table,
                                'data', e.evidence_data,
                                'collected_at', e.collected_at
                            )
                            ORDER BY e.evidence_id
                        )
                        FROM monitoring.investigation_evidence e
                        WHERE e.hypothesis_id = h.hypothesis_id
                    ),
                    '[]'::JSONB
                )
            )
            ORDER BY h.hypothesis_id
        ),
        '[]'::JSONB
    )
    INTO v_hypotheses
    FROM monitoring.investigation_hypotheses h
    WHERE h.case_id = p_case_id;

    v_schema := split_part(v_case.source_table, '.', 1);
    v_object := split_part(v_case.source_table, '.', 2);

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'dataset', affected_dataset,
                'depth', dependency_depth
            )
            ORDER BY dependency_depth, affected_dataset
        ),
        '[]'::JSONB
    )
    INTO v_impact
    FROM monitoring.get_downstream_impact(
        v_schema,
        v_object
    );

    SELECT COALESCE(
        jsonb_agg(
            jsonb_build_object(
                'dataset', source_dataset,
                'depth', dependency_depth
            )
            ORDER BY dependency_depth, source_dataset
        ),
        '[]'::JSONB
    )
    INTO v_upstream
    FROM monitoring.get_upstream_lineage(
        v_schema,
        v_object
    );

    RETURN jsonb_build_object(
        'case_id', v_case.case_id,
        'monitoring_run_id', v_case.run_id,
        'investigation_type', v_case.investigation_type,
        'source_table', v_case.source_table,
        'status', v_case.status,
        'root_cause_category', v_case.root_cause_category,
        'summary', v_case.summary,
        'created_at', v_case.created_at,
        'completed_at', v_case.completed_at,
        'hypotheses', v_hypotheses,
        'upstream_lineage', v_upstream,
        'downstream_impact', v_impact,
        'impact_is_potential', TRUE
    );
END;
$function$;
