

-- TRY THE DIAGNOSTICS ON THE CURRENT DATA (read-only)


SELECT jsonb_pretty(
    monitoring.diagnose_duplicate_orders()
);


SELECT jsonb_pretty(
    monitoring.diagnose_missing_customers()
);


SELECT jsonb_pretty(
    monitoring.diagnose_payment_integrity()
);



-- PREREQUISITES


-- END-TO-END ROOT-CAUSE INVESTIGATION TESTS


--  VERIFY PREREQUISITES

--  Check investigation tables.
SELECT
    table_schema,
    table_name
FROM information_schema.tables
WHERE table_schema = 'monitoring'
  AND table_name IN (
      'investigation_cases',
      'investigation_hypotheses',
      'investigation_evidence'
  )
ORDER BY table_name;


--  
SELECT
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS arguments
FROM pg_proc p
JOIN pg_namespace n
    ON n.oid = p.pronamespace
WHERE n.nspname = 'monitoring'
  AND p.proname IN (
      'diagnose_duplicate_orders',
      'diagnose_missing_customers',
      'diagnose_payment_integrity',
      'record_investigation_finding',
      'run_investigation',
      'get_investigation_report'
  )
ORDER BY p.proname;


--  Verify Module 07 lineage functions.
SELECT
    p.proname AS function_name
FROM pg_proc p
JOIN pg_namespace n
    ON n.oid = p.pronamespace
WHERE n.nspname = 'monitoring'
  AND p.proname IN (
      'get_downstream_impact',
      'get_upstream_lineage'
  )
ORDER BY p.proname;


--  Verify required database objects.
SELECT
    object_name,
    to_regclass(object_name) AS resolved_object
FROM (
    VALUES
        ('raw.orders'),
        ('raw.customers'),
        ('raw.order_payments'),
        ('core.orders'),
        ('core.customers'),
        ('core.order_payments'),
        ('monitoring.rule_runs')
) AS objects(object_name);


--  Confirm the customer-reference rule exists.
SELECT
    r.rule_id,
    r.rule_name,
    r.rule_type,
    r.is_active
FROM monitoring.contract_rules r
JOIN monitoring.data_contracts c
    ON c.contract_id = r.contract_id
WHERE c.contract_name = 'olist_raw_orders_contract'
  AND r.rule_name = 'customer_reference_valid';



--  DUPLICATE ORDER  ->  RAW_DUPLICATES_EXIST should be SUPPORTED


-- TEST 1: DUPLICATE ORDER INVESTIGATION

BEGIN;


SET LOCAL lock_timeout = '5s';


SET LOCAL statement_timeout = '120s';


-- 1.1 Choose two existing order IDs.
CREATE TEMP TABLE fi_duplicate_ids
ON COMMIT DROP AS
SELECT
    MIN(order_id)::TEXT AS duplicate_id,
    MAX(order_id)::TEXT AS original_id
FROM raw.orders
WHERE order_id IS NOT NULL;


-- 1.2 Inject duplicate order ID.
UPDATE raw.orders o
SET order_id = f.duplicate_id
FROM fi_duplicate_ids f
WHERE o.order_id = f.original_id
  AND f.duplicate_id <> f.original_id;


-- 1.3 Verify duplicate exists.
SELECT
    o.order_id,
    COUNT(*) AS occurrences
FROM raw.orders o
JOIN fi_duplicate_ids f
    ON o.order_id = f.duplicate_id
GROUP BY o.order_id;


-- 1.4 Execute the real Module 06 UNIQUE rule.
CREATE TEMP TABLE fi_duplicate_run (
    run_id BIGINT
) ON COMMIT DROP;


INSERT INTO fi_duplicate_run (run_id)
SELECT monitoring.evaluate_contract_rule(r.rule_id)
FROM monitoring.contract_rules r
JOIN monitoring.data_contracts c
    ON c.contract_id = r.contract_id
WHERE c.contract_name = 'olist_raw_orders_contract'
  AND r.rule_name = 'order_id_unique'
  AND r.is_active = TRUE;


-- 1.5 Verify the quality check failed.
SELECT
    rr.run_id,
    rr.rule_name,
    rr.source_table,
    rr.violation_count,
    rr.status
FROM monitoring.rule_runs rr
JOIN fi_duplicate_run f
    ON f.run_id = rr.run_id;


-- 1.6 Execute root-cause investigation.
CREATE TEMP TABLE fi_duplicate_case (
    case_id BIGINT
) ON COMMIT DROP;


INSERT INTO fi_duplicate_case (case_id)
SELECT monitoring.run_investigation(
    f.run_id,
    'DUPLICATE_ORDERS'
)
FROM fi_duplicate_run f
JOIN monitoring.rule_runs rr
    ON rr.run_id = f.run_id
WHERE rr.status = 'FAIL';


-- 1.7 Inspect investigation hypotheses.
SELECT
    c.case_id,
    c.status AS case_status,
    h.hypothesis_code,
    h.result
FROM fi_duplicate_case f
JOIN monitoring.investigation_cases c
    ON c.case_id = f.case_id
JOIN monitoring.investigation_hypotheses h
    ON h.case_id = c.case_id
ORDER BY h.hypothesis_code;


-- 1.8 Inspect evidence.
SELECT
    e.evidence_id,
    e.evidence_type,
    e.source_table,
    jsonb_pretty(e.evidence_data) AS evidence
FROM fi_duplicate_case f
JOIN monitoring.investigation_evidence e
    ON e.case_id = f.case_id
ORDER BY e.evidence_id;


-- 1.9 Generate complete investigation report.
SELECT
    f.case_id,
    jsonb_pretty(
        monitoring.get_investigation_report(f.case_id)
    ) AS investigation_report
FROM fi_duplicate_case f;


-- 1.10 Verify expected findings.
SELECT
    COUNT(*) FILTER (
        WHERE h.hypothesis_code = 'RAW_DUPLICATES_EXIST'
          AND h.result = 'SUPPORTED'
    ) AS supported_raw_duplicate_hypotheses,

    COUNT(*) FILTER (
        WHERE h.hypothesis_code = 'INGESTION_CAUSED_DUPLICATES'
          AND h.result = 'INCONCLUSIVE'
    ) AS inconclusive_ingestion_hypotheses
FROM fi_duplicate_case f
JOIN monitoring.investigation_hypotheses h
    ON h.case_id = f.case_id;


-- 1.11 Restore original data.
ROLLBACK;




-- TEST 2  MISSING CUSTOMER  ->  SOURCE_CUSTOMERS_MISSING should be SUPPORTED


-- TEST 2: MISSING CUSTOMER INVESTIGATION

BEGIN;


SET LOCAL lock_timeout = '5s';


SET LOCAL statement_timeout = '120s';


-- 2.1 Inject invalid customer reference.
UPDATE raw.orders
SET customer_id = 'DATADOC_FAULT_CUSTOMER_999'
WHERE order_id = (
    SELECT MIN(order_id)
    FROM raw.orders
);


-- 2.2 Verify the invalid reference.
SELECT
    o.order_id,
    o.customer_id
FROM raw.orders o
WHERE o.customer_id = 'DATADOC_FAULT_CUSTOMER_999'
  AND NOT EXISTS (
      SELECT 1
      FROM core.customers c
      WHERE c.customer_id::TEXT = o.customer_id::TEXT
  );


-- 2.3 Execute real Module 06 foreign-key rule.
CREATE TEMP TABLE fi_customer_run (
    run_id BIGINT
) ON COMMIT DROP;


INSERT INTO fi_customer_run (run_id)
SELECT monitoring.evaluate_contract_rule(r.rule_id)
FROM monitoring.contract_rules r
JOIN monitoring.data_contracts c
    ON c.contract_id = r.contract_id
WHERE c.contract_name = 'olist_raw_orders_contract'
  AND r.rule_name = 'customer_reference_valid'
  AND r.is_active = TRUE;


-- 2.4 Verify monitoring failure.
SELECT
    rr.run_id,
    rr.rule_name,
    rr.violation_count,
    rr.status
FROM fi_customer_run f
JOIN monitoring.rule_runs rr
    ON rr.run_id = f.run_id;


-- 2.5 Run customer-reference investigation.
CREATE TEMP TABLE fi_customer_case (
    case_id BIGINT
) ON COMMIT DROP;


INSERT INTO fi_customer_case (case_id)
SELECT monitoring.run_investigation(
    f.run_id,
    'MISSING_CUSTOMERS'
)
FROM fi_customer_run f
JOIN monitoring.rule_runs rr
    ON rr.run_id = f.run_id
WHERE rr.status = 'FAIL';


-- 2.6 Inspect hypotheses.
SELECT
    c.case_id,
    h.hypothesis_code,
    h.result
FROM fi_customer_case f
JOIN monitoring.investigation_cases c
    ON c.case_id = f.case_id
JOIN monitoring.investigation_hypotheses h
    ON h.case_id = c.case_id
ORDER BY h.hypothesis_code;


-- 2.7 Inspect complete report.
SELECT
    f.case_id,
    jsonb_pretty(
        monitoring.get_investigation_report(f.case_id)
    ) AS investigation_report
FROM fi_customer_case f;


-- 2.8 Verify missing-source hypothesis.
SELECT
    COUNT(*) AS supported_source_missing_findings
FROM fi_customer_case f
JOIN monitoring.investigation_hypotheses h
    ON h.case_id = f.case_id
WHERE h.hypothesis_code = 'SOURCE_CUSTOMERS_MISSING'
  AND h.result = 'SUPPORTED';


-- 2.9 Restore original data.
ROLLBACK;




-- TEST 3  ORPHAN PAYMENT  ->  RAW_ORPHAN_PAYMENTS should be SUPPORTED

-- No contract rule covers payments, so the test records a synthetic FAIL run
-- whose violation count comes from diagnose_payment_integrity().

-- TEST 3: PAYMENT INTEGRITY INVESTIGATION

BEGIN;


SET LOCAL lock_timeout = '5s';


SET LOCAL statement_timeout = '120s';


-- 3.1 Inject orphan payment reference.
UPDATE raw.order_payments
SET order_id = 'DATADOC_FAULT_ORDER_999'
WHERE ctid = (
    SELECT ctid
    FROM raw.order_payments
    LIMIT 1
);


-- 3.2 Verify orphan payment.
SELECT
    p.order_id,
    COUNT(*) AS orphan_payment_rows
FROM raw.order_payments p
WHERE p.order_id = 'DATADOC_FAULT_ORDER_999'
  AND NOT EXISTS (
      SELECT 1
      FROM raw.orders o
      WHERE o.order_id::TEXT = p.order_id::TEXT
  )
GROUP BY p.order_id;


-- 3.3 Execute payment diagnostic.
SELECT jsonb_pretty(
    monitoring.diagnose_payment_integrity()
) AS payment_diagnostic;


-- 3.4 Create a synthetic failed monitoring run.
-- This isolates the Module 08 payment investigation
-- because Module 06 does not yet have a registered
-- payment-integrity contract rule.

CREATE TEMP TABLE fi_payment_run (
    run_id BIGINT
) ON COMMIT DROP;


WITH inserted_run AS (
    INSERT INTO monitoring.rule_runs (
        rule_name,
        source_table,
        violation_count,
        status,
        completed_at
    )
    VALUES (
        'payment_integrity_test',
        'raw.order_payments',
        1,
        'FAIL',
        NOW()
    )
    RETURNING run_id
)
INSERT INTO fi_payment_run (run_id)
SELECT run_id
FROM inserted_run;


-- 3.5 Run investigation.
CREATE TEMP TABLE fi_payment_case (
    case_id BIGINT
) ON COMMIT DROP;


INSERT INTO fi_payment_case (case_id)
SELECT monitoring.run_investigation(
    run_id,
    'PAYMENT_INTEGRITY'
)
FROM fi_payment_run;


-- 3.6 Inspect hypotheses.
SELECT
    h.hypothesis_code,
    h.result
FROM fi_payment_case f
JOIN monitoring.investigation_hypotheses h
    ON h.case_id = f.case_id
ORDER BY h.hypothesis_code;


-- 3.7 Inspect complete investigation report.
SELECT
    f.case_id,
    jsonb_pretty(
        monitoring.get_investigation_report(f.case_id)
    ) AS investigation_report
FROM fi_payment_case f;


-- 3.8 Verify orphan-payment hypothesis.
SELECT
    COUNT(*) AS supported_orphan_payment_findings
FROM fi_payment_case f
JOIN monitoring.investigation_hypotheses h
    ON h.case_id = f.case_id
WHERE h.hypothesis_code = 'RAW_ORPHAN_PAYMENTS'
  AND h.result = 'SUPPORTED';


-- 3.9 Restore original data.
ROLLBACK;




-- TEST 5  LINEAGE INTEGRATION


-- TEST 5: VERIFY LINEAGE INTEGRATION

-- Downstream impact from raw.orders.
SELECT *
FROM monitoring.get_downstream_impact(
    'raw',
    'orders'
);


-- Upstream dependencies of analytics.daily_kpis.
SELECT *
FROM monitoring.get_upstream_lineage(
    'analytics',
    'daily_kpis'
);


-- Downstream impact from raw.order_payments.
SELECT *
FROM monitoring.get_downstream_impact(
    'raw',
    'order_payments'
);



-- TEST 6  ROLLBACK SAFETY: no injected values remain


-- TEST 6: VERIFY ROLLBACK SAFETY

-- Confirm injected customer reference is absent.
SELECT COUNT(*) AS injected_customer_rows
FROM raw.orders
WHERE customer_id = 'DATADOC_FAULT_CUSTOMER_999';


-- Confirm injected payment reference is absent.
SELECT COUNT(*) AS injected_payment_rows
FROM raw.order_payments
WHERE order_id = 'DATADOC_FAULT_ORDER_999';


-- Confirm raw order duplicates.
-- This should return zero if the original raw dataset
-- had no duplicates before testing.
SELECT COUNT(*) AS duplicate_order_keys
FROM (
    SELECT order_id
    FROM raw.orders
    WHERE order_id IS NOT NULL
    GROUP BY order_id
    HAVING COUNT(*) > 1
) duplicates;



-- TEST 7  ENGINE OBJECTS EXIST


-- TEST 7: VERIFY MODULE 08 OBJECTS

SELECT
    p.proname AS function_name,
    pg_get_function_identity_arguments(p.oid) AS arguments
FROM pg_proc p
JOIN pg_namespace n
    ON n.oid = p.pronamespace
WHERE n.nspname = 'monitoring'
  AND p.proname IN (
      'diagnose_duplicate_orders',
      'diagnose_missing_customers',
      'diagnose_payment_integrity',
      'record_investigation_finding',
      'run_investigation',
      'get_investigation_report'
  )
ORDER BY p.proname;
