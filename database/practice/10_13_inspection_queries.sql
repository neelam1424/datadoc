-- practice/10_13_inspection_queries.sql
-- Ad-hoc inspection and development queries moved out of 10-13 on 2026-11-29
-- to keep the engine scripts short. Kept unchanged for reference.


-- ======================================================================
-- From 10_*.sql
-- ======================================================================

SELECT *
FROM monitoring.data_contracts;

-- Inspect the contract

SELECT
    c.contract_name,
    c.schema_name,
    c.table_name,
    r.rule_name,
    r.rule_type,
    r.column_name,
    r.severity,
    r.rule_parameters
FROM monitoring.data_contracts c
JOIN monitoring.contract_rules r
    ON c.contract_id = r.contract_id
WHERE c.contract_name = 'olist_raw_orders_contract'
ORDER BY r.rule_id;

SELECT
    rule_id,
    rule_name,
    rule_type
FROM monitoring.contract_rules
ORDER BY rule_id;

SELECT monitoring.evaluate_contract_rule(1);

SELECT monitoring.evaluate_contract_rule(r.rule_id)
FROM monitoring.contract_rules r
JOIN monitoring.data_contracts c
    ON r.contract_id = c.contract_id
WHERE c.contract_name = 'olist_raw_orders_contract'
  AND r.rule_name = 'order_id_required';

SELECT
    run_id,
    rule_name,
    violation_count,
    status
FROM monitoring.rule_runs
ORDER BY run_id DESC
LIMIT 5;

---- executing all five rules

SELECT
    r.rule_name,
    monitoring.evaluate_contract_rule(r.rule_id) AS run_id
FROM monitoring.contract_rules r
JOIN monitoring.data_contracts c
    ON r.contract_id = c.contract_id
WHERE c.contract_name = 'olist_raw_orders_contract'
  AND c.is_active
  AND r.is_active
ORDER BY r.rule_id;

-- checking whats wrong

SELECT
    run_id,
    rule_name,
    violation_count,
    status,
    completed_at - started_at AS execution_time
FROM monitoring.rule_runs
ORDER BY run_id DESC
LIMIT 5;

SELECT
    rule_name,
    violation_count,
    status,
    completed_at - started_at AS execution_time
FROM monitoring.rule_runs
ORDER BY run_id DESC
LIMIT 10;

------------

SELECT
    run_id,
    rule_name,
    source_table,
    violation_count,
    status,
    completed_at
FROM monitoring.rule_runs
ORDER BY run_id DESC
LIMIT 10;

--Inspecting violation evidence

SELECT
    v.run_id,
    r.rule_name,
    v.record_key,
    v.violation_type,
    v.violation_details
FROM monitoring.rule_violations v
JOIN monitoring.rule_runs r
    ON v.run_id = r.run_id
ORDER BY v.violation_id DESC
LIMIT 20;

SELECT
    c.contract_name,
    monitoring.calculate_contract_score(c.contract_id)
        AS quality_score
FROM monitoring.data_contracts c
WHERE c.contract_name = 'olist_raw_orders_contract';

SELECT
    c.contract_name,
    s.total_rules,
    s.passed_rules,
    s.failed_rules,
    s.quality_score,
    s.calculated_at
FROM monitoring.quality_scores s
JOIN monitoring.data_contracts c
    ON s.contract_id = c.contract_id
ORDER BY s.score_id DESC
LIMIT 5;

SELECT
    c.contract_name,
    s.total_rules,
    s.passed_rules,
    s.failed_rules,
    s.quality_score
FROM monitoring.quality_scores s
JOIN monitoring.data_contracts c
    ON s.contract_id = c.contract_id
ORDER BY s.score_id DESC
LIMIT 1;

SELECT
    run_id,
    old_status,
    new_status,
    changed_at
FROM monitoring.rule_run_audit
ORDER BY audit_id DESC
LIMIT 10;


-- ======================================================================
-- From 11_*.sql
-- ======================================================================

SELECT
    schema_name,
    object_name,
    to_regclass(
        format('%I.%I', schema_name, object_name)
    ) AS database_object
FROM monitoring.lineage_nodes
ORDER BY schema_name, object_name;

SELECT
    u.schema_name || '.' || u.object_name AS upstream,
    d.schema_name || '.' || d.object_name AS downstream,
    e.relationship_type
FROM monitoring.lineage_edges e
JOIN monitoring.lineage_nodes u
    ON e.upstream_node_id = u.node_id
JOIN monitoring.lineage_nodes d
    ON e.downstream_node_id = d.node_id
ORDER BY upstream, downstream;

---Recursive cte

SELECT
    d.schema_name || '.' || d.object_name
        AS directly_affected
FROM monitoring.lineage_edges e
JOIN monitoring.lineage_nodes u
    ON e.upstream_node_id = u.node_id
JOIN monitoring.lineage_nodes d
    ON e.downstream_node_id = d.node_id
WHERE u.schema_name = 'raw'
  AND u.object_name = 'orders';

WITH RECURSIVE downstream AS (

    -- Anchor: start at raw.orders.
    SELECT
        node_id,
        schema_name,
        object_name,
        0 AS depth,
        ARRAY[node_id] AS visited
    FROM monitoring.lineage_nodes
    WHERE schema_name = 'raw'
      AND object_name = 'orders'

    UNION ALL

    -- Recursive step: follow downstream edges.
    SELECT
        n.node_id,
        n.schema_name,
        n.object_name,
        d.depth + 1,
        d.visited || n.node_id
    FROM downstream d
    JOIN monitoring.lineage_edges e
        ON e.upstream_node_id = d.node_id
    JOIN monitoring.lineage_nodes n
        ON n.node_id = e.downstream_node_id
    WHERE NOT n.node_id = ANY(d.visited)
      AND d.depth < 20
)
SELECT
    schema_name || '.' || object_name AS dataset,
    MIN(depth) AS dependency_depth
FROM downstream
WHERE depth > 0
GROUP BY schema_name, object_name
ORDER BY dependency_depth, dataset;

SELECT *
FROM monitoring.get_upstream_lineage(
    'analytics',
    'monthly_revenue_mv'
);

-------finding failed run
SELECT
    run_id,
    rule_name,
    source_table,
    violation_count,
    status
FROM monitoring.rule_runs
WHERE status = 'FAIL'
ORDER BY run_id DESC
LIMIT 10;

SELECT *
FROM monitoring.get_rule_run_impact(
    YOUR_RUN_ID_HERE
);

-------------

SELECT *
FROM monitoring.get_downstream_impact(
    'raw',
    'orders'
);

------Verification

SELECT
    (SELECT COUNT(*)
     FROM monitoring.lineage_nodes) AS total_nodes,

    (SELECT COUNT(*)
     FROM monitoring.lineage_edges) AS total_edges;

SELECT *
FROM monitoring.get_downstream_impact(
    'raw',
    'orders'
);

SELECT *
FROM monitoring.get_upstream_lineage(
    'analytics',
    'monthly_revenue_mv'
);

WITH RECURSIVE paths AS (
    SELECT
        node_id AS start_node,
        node_id AS current_node,
        ARRAY[node_id] AS visited,
        FALSE AS has_cycle,
        0 AS depth
    FROM monitoring.lineage_nodes

    UNION ALL

    SELECT
        p.start_node,
        e.downstream_node_id,
        p.visited || e.downstream_node_id,
        e.downstream_node_id = ANY(p.visited),
        p.depth + 1
    FROM paths p
    JOIN monitoring.lineage_edges e
        ON e.upstream_node_id = p.current_node
    WHERE NOT p.has_cycle
      AND p.depth < 20
)
SELECT COUNT(*) AS cycle_count
FROM paths
WHERE has_cycle;


-- ======================================================================
-- From 13_*.sql
-- ======================================================================

-- Confirm our investigation registry exists.
SELECT
    table_name,
    column_name,
    data_type
FROM information_schema.columns
WHERE table_schema = 'monitoring'
  AND table_name IN (
      'investigation_cases',
      'investigation_hypotheses',
      'investigation_evidence'
  )
ORDER BY table_name, ordinal_position;

-- Check the source columns needed for fault injection.
SELECT
    table_schema,
    table_name,
    column_name,
    data_type
FROM information_schema.columns
WHERE
    (table_schema = 'raw'
     AND table_name IN ('orders', 'customers', 'order_payments'))
    OR
    (table_schema = 'core'
     AND table_name IN ('orders', 'customers', 'order_payments'))
ORDER BY table_schema, table_name, ordinal_position;

BEGIN;

SET LOCAL lock_timeout = '5s';

SET LOCAL statement_timeout = '60s';

-- Choose two distinct order IDs.
CREATE TEMP TABLE fi_duplicate_ids
ON COMMIT DROP AS
SELECT
    MIN(order_id)::TEXT AS duplicate_id,
    MAX(order_id)::TEXT AS original_id
FROM raw.orders
WHERE order_id IS NOT NULL;

-- Change one order to use another order's ID.
UPDATE raw.orders o
SET order_id = f.duplicate_id
FROM fi_duplicate_ids f
WHERE o.order_id = f.original_id
  AND f.duplicate_id <> f.original_id;

-- Verify that the duplicate now exists.
SELECT
    o.order_id,
    COUNT(*) AS occurrences
FROM raw.orders o
JOIN fi_duplicate_ids f
    ON o.order_id = f.duplicate_id
GROUP BY o.order_id;

-- Undo the fault.
ROLLBACK;
