--MONITORING FUNCTIONS


-- store one row for every execution
CREATE TABLE IF NOT EXISTS monitoring.rule_runs(
    run_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    rule_name TEXT NOT NULL,
    source_table TEXT NOT NULL,

    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,

    violation_count BIGINT NOT NULL DEFAULT 0,

    status TEXT NOT NULL DEFAULT 'RUNNING'
        CHECK (status IN('RUNNING','PASS','FAIL','ERROR')),

    error_message TEXT

);

-- stores the evidence discovered during that execution.

CREATE TABLE IF NOT EXISTS monitoring.rule_violations (
    violation_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    run_id BIGINT NOT NULL
        REFERENCES monitoring.rule_runs(run_id),

    record_key TEXT NOT NULL,
    violation_type TEXT NOT NULL,
    violation_details JSONB,

    detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


SELECT table_name
FROM information_schema.tables
WHERE table_schema = 'monitoring'
ORDER BY table_name;


-- FUnction to check duplicate order

CREATE OR REPLACE FUNCTION monitoring.check_duplicate_orders()
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_run_id BIGINT;
    v_violation_count BIGINT;
BEGIN
    -- Create a new monitoring run.
    INSERT INTO monitoring.rule_runs (
        rule_name,
        source_table
    )
    VALUES (
        'duplicate_order_id',
        'raw.orders'
    )
    RETURNING run_id INTO v_run_id;

    -- Store the duplicated order IDs.
    INSERT INTO monitoring.rule_violations (
        run_id,
        record_key,
        violation_type,
        violation_details
    )
    SELECT
        v_run_id,
        TRIM(order_id),
        'DUPLICATE_ORDER_ID',
        jsonb_build_object(
            'occurrences', COUNT(*)
        )
    FROM raw.orders
    WHERE NULLIF(TRIM(order_id), '') IS NOT NULL
    GROUP BY TRIM(order_id)
    HAVING COUNT(*) > 1;

    -- Count how many duplicate keys were found.
    GET DIAGNOSTICS v_violation_count = ROW_COUNT;

    -- Update the execution status.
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



SELECT monitoring.check_duplicate_orders();


SELECT
    run_id,
    rule_name,
    violation_count,
    status,
    started_at,
    completed_at
FROM monitoring.rule_runs
ORDER BY run_id DESC
LIMIT 5;


--creating a missing cutomer reference rule



CREATE OR REPLACE FUNCTION monitoring.check_missing_customers()
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE
    v_run_id BIGINT;
    v_count BIGINT;
BEGIN
    INSERT INTO monitoring.rule_runs (
        rule_name,
        source_table
    )
    VALUES (
        'missing_customer_reference',
        'raw.orders'
    )
    RETURNING run_id INTO v_run_id;

    INSERT INTO monitoring.rule_violations (
        run_id,
        record_key,
        violation_type,
        violation_details
    )
    SELECT
        v_run_id,
        COALESCE(NULLIF(TRIM(o.order_id), ''), '<missing order_id>'),
        'MISSING_CUSTOMER_REFERENCE',
        jsonb_build_object(
            'customer_id', o.customer_id
        )
    FROM raw.orders o
    LEFT JOIN core.customers c
        ON TRIM(o.customer_id) = c.customer_id
    WHERE c.customer_id IS NULL;

    GET DIAGNOSTICS v_count = ROW_COUNT;

    UPDATE monitoring.rule_runs
    SET
        completed_at = NOW(),
        violation_count = v_count,
        status = CASE WHEN v_count = 0 THEN 'PASS'
                      ELSE 'FAIL' END
    WHERE run_id = v_run_id;

    RETURN v_run_id;
END;
$$;



-- creating the monitoring procedure


CREATE OR REPLACE PROCEDURE monitoring.run_basic_checks()
LANGUAGE plpgsql
AS $$
DECLARE
    v_duplicate_run BIGINT;
    v_customer_run BIGINT;
BEGIN
    v_duplicate_run :=
        monitoring.check_duplicate_orders();

    v_customer_run :=
        monitoring.check_missing_customers();

    RAISE NOTICE
        'Monitoring completed. Duplicate run: %, Customer reference run: %',
        v_duplicate_run,
        v_customer_run;
END;
$$;


CALL monitoring.run_basic_checks();


SELECT
    run_id,
    rule_name,
    violation_count,
    status
FROM monitoring.rule_runs
ORDER BY run_id DESC
LIMIT 10;



--- triggeres


CREATE TABLE IF NOT EXISTS monitoring.rule_run_audit (
    audit_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_id BIGINT NOT NULL
        REFERENCES monitoring.rule_runs(run_id),
    old_status TEXT,
    new_status TEXT NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    changed_by TEXT NOT NULL DEFAULT CURRENT_USER
);




CREATE OR REPLACE FUNCTION monitoring.audit_rule_run_status()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO monitoring.rule_run_audit (
        run_id,
        old_status,
        new_status
    )
    VALUES (
        NEW.run_id,
        OLD.status,
        NEW.status
    );

    RETURN NEW;
END;
$$;



DROP TRIGGER IF EXISTS trg_audit_rule_run_status
ON monitoring.rule_runs;

CREATE TRIGGER trg_audit_rule_run_status
AFTER UPDATE OF status
ON monitoring.rule_runs
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION monitoring.audit_rule_run_status();


CALL monitoring.run_basic_checks();

SELECT *
FROM monitoring.rule_run_audit
ORDER BY audit_id DESC
LIMIT 10;



--- 


BEGIN;

SELECT monitoring.check_duplicate_orders();

SELECT
    run_id,
    rule_name,
    status
FROM monitoring.rule_runs
ORDER BY run_id DESC
LIMIT 1;

ROLLBACK;



---- demo


CREATE OR REPLACE FUNCTION monitoring.demo_exception_handling()
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
    v_result INTEGER;
BEGIN
    BEGIN
        v_result := 10 / 0;

        RETURN v_result::TEXT;

    EXCEPTION
        WHEN division_by_zero THEN
            RETURN 'ERROR HANDLED: Division by zero';
    END;
END;
$$;


SELECT monitoring.demo_exception_handling();


-- INtegration testing


CALL monitoring.run_basic_checks();



-- Recent monitoring runs
SELECT
    run_id,
    rule_name,
    source_table,
    violation_count,
    status
FROM monitoring.rule_runs
ORDER BY run_id DESC
LIMIT 10;


-- Recorded violations
SELECT
    run_id,
    record_key,
    violation_type,
    violation_details
FROM monitoring.rule_violations
ORDER BY violation_id DESC
LIMIT 20;


-- Audit history
SELECT
    run_id,
    old_status,
    new_status,
    changed_at
FROM monitoring.rule_run_audit
ORDER BY audit_id DESC
LIMIT 20;
