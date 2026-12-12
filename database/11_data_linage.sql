-- 11_data_linage.sql
-- DATA LINEAGE AND IMPACT ANALYSIS
--
-- Lineage is stored as data: datasets are nodes, 'B is built from A' is an edge.
-- Recursive CTEs walk the edges to find what a dataset depends on (upstream)
-- and what could be affected by a problem in it (downstream).
--
-- Objects created here:
--   tables     monitoring.lineage_nodes, monitoring.lineage_edges
--   functions  monitoring.get_downstream_impact(schema, object)
--              monitoring.get_upstream_lineage(schema, object)
--              monitoring.get_rule_run_impact(run_id)



--  LINEAGE TABLES


CREATE TABLE IF NOT EXISTS monitoring.lineage_nodes (
    node_id BIGINT GENERATED ALWAYS AS IDENTITY
        PRIMARY KEY,

    schema_name TEXT NOT NULL,
    object_name TEXT NOT NULL,

    object_type TEXT NOT NULL
        CHECK (
            object_type IN (
                'TABLE',
                'VIEW',
                'MATERIALIZED_VIEW'
            )
        ),

    description TEXT,

    UNIQUE (schema_name, object_name)
);


CREATE TABLE IF NOT EXISTS monitoring.lineage_edges (
    edge_id BIGINT GENERATED ALWAYS AS IDENTITY
        PRIMARY KEY,

    upstream_node_id BIGINT NOT NULL
        REFERENCES monitoring.lineage_nodes(node_id),

    downstream_node_id BIGINT NOT NULL
        REFERENCES monitoring.lineage_nodes(node_id),

    relationship_type TEXT NOT NULL DEFAULT 'DERIVES_FROM',

    CHECK (upstream_node_id <> downstream_node_id),

    UNIQUE (upstream_node_id, downstream_node_id)
);



--   REGISTER THE DATASETS (NODES)


INSERT INTO monitoring.lineage_nodes (
    schema_name,
    object_name,
    object_type,
    description
)
VALUES
    ('raw', 'orders', 'TABLE',
     'Original orders source data'),

    ('raw', 'order_payments', 'TABLE',
     'Original payment records'),

    ('core', 'orders', 'TABLE',
     'Structured orders data'),

    ('core', 'order_payments', 'TABLE',
     'Structured payment data'),

    ('analytics', 'order_summary', 'VIEW',
     'Order-level analytical summary'),

    ('analytics', 'daily_kpis', 'VIEW',
     'Daily business KPIs'),

    ('analytics', 'monthly_revenue_mv',
     'MATERIALIZED_VIEW',
     'Monthly revenue materialized view')
ON CONFLICT (schema_name, object_name)
DO NOTHING;



-- STEP 3  REGISTER THE DEPENDENCIES (EDGES)

-- raw.orders -> core.orders -> analytics.order_summary -> daily_kpis / monthly_revenue_mv
-- raw.order_payments -> core.order_payments -> analytics.order_summary

WITH dependencies (
    upstream_schema,
    upstream_object,
    downstream_schema,
    downstream_object
) AS (
    VALUES
        ('raw', 'orders',
         'core', 'orders'),

        ('raw', 'order_payments',
         'core', 'order_payments'),

        ('core', 'orders',
         'analytics', 'order_summary'),

        ('core', 'order_payments',
         'analytics', 'order_summary'),

        ('analytics', 'order_summary',
         'analytics', 'daily_kpis'),

        ('analytics', 'order_summary',
         'analytics', 'monthly_revenue_mv')
)
INSERT INTO monitoring.lineage_edges (
    upstream_node_id,
    downstream_node_id
)
SELECT
    u.node_id,
    d.node_id
FROM dependencies dep
JOIN monitoring.lineage_nodes u
    ON u.schema_name = dep.upstream_schema
   AND u.object_name = dep.upstream_object
JOIN monitoring.lineage_nodes d
    ON d.schema_name = dep.downstream_schema
   AND d.object_name = dep.downstream_object
ON CONFLICT (upstream_node_id, downstream_node_id)
DO NOTHING;



-- STEP 4  IMPACT FUNCTIONS (RECURSIVE CTEs)

-- get_downstream_impact: every dataset that reads, directly or indirectly, from the given one.
-- get_upstream_lineage:  every dataset the given one is built from.
-- get_rule_run_impact:   downstream impact of the dataset a failed rule run checked.

CREATE OR REPLACE FUNCTION monitoring.get_downstream_impact(
    p_schema_name TEXT,
    p_object_name TEXT
)
RETURNS TABLE (
    affected_dataset TEXT,
    dependency_depth INTEGER
)
LANGUAGE sql
STABLE
AS $$
    WITH RECURSIVE downstream AS (
        SELECT
            node_id,
            0 AS depth,
            ARRAY[node_id] AS visited
        FROM monitoring.lineage_nodes
        WHERE schema_name = p_schema_name
          AND object_name = p_object_name

        UNION ALL

        SELECT
            e.downstream_node_id,
            d.depth + 1,
            d.visited || e.downstream_node_id
        FROM downstream d
        JOIN monitoring.lineage_edges e
            ON e.upstream_node_id = d.node_id
        WHERE NOT e.downstream_node_id = ANY(d.visited)
          AND d.depth < 20
    )
    SELECT
        n.schema_name || '.' || n.object_name,
        MIN(d.depth)::INTEGER
    FROM downstream d
    JOIN monitoring.lineage_nodes n
        ON d.node_id = n.node_id
    WHERE d.depth > 0
    GROUP BY n.schema_name, n.object_name
    ORDER BY MIN(d.depth), n.schema_name, n.object_name;
$$;


CREATE OR REPLACE FUNCTION monitoring.get_upstream_lineage(
    p_schema_name TEXT,
    p_object_name TEXT
)
RETURNS TABLE (
    source_dataset TEXT,
    dependency_depth INTEGER
)
LANGUAGE sql
STABLE
AS $$
    WITH RECURSIVE upstream AS (
        SELECT
            node_id,
            0 AS depth,
            ARRAY[node_id] AS visited
        FROM monitoring.lineage_nodes
        WHERE schema_name = p_schema_name
          AND object_name = p_object_name

        UNION ALL

        SELECT
            e.upstream_node_id,
            u.depth + 1,
            u.visited || e.upstream_node_id
        FROM upstream u
        JOIN monitoring.lineage_edges e
            ON e.downstream_node_id = u.node_id
        WHERE NOT e.upstream_node_id = ANY(u.visited)
          AND u.depth < 20
    )
    SELECT
        n.schema_name || '.' || n.object_name,
        MIN(u.depth)::INTEGER
    FROM upstream u
    JOIN monitoring.lineage_nodes n
        ON u.node_id = n.node_id
    WHERE u.depth > 0
    GROUP BY n.schema_name, n.object_name
    ORDER BY MIN(u.depth), n.schema_name, n.object_name;
$$;


CREATE OR REPLACE FUNCTION monitoring.get_rule_run_impact(
    p_run_id BIGINT
)
RETURNS TABLE (
    run_id BIGINT,
    rule_name TEXT,
    violation_count BIGINT,
    affected_dataset TEXT,
    dependency_depth INTEGER
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_run RECORD;
    v_schema_name TEXT;
    v_table_name TEXT;
BEGIN
    SELECT
        rr.run_id,
        rr.rule_name,
        rr.source_table,
        rr.violation_count,
        rr.status
    INTO v_run
    FROM monitoring.rule_runs rr
    WHERE rr.run_id = p_run_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION
            'Monitoring run % not found', p_run_id;
    END IF;

    IF v_run.status <> 'FAIL' THEN
        RETURN;
    END IF;

    -- Convert 'raw.orders' into schema and table.
    v_schema_name := split_part(
        v_run.source_table, '.', 1
    );

    v_table_name := split_part(
        v_run.source_table, '.', 2
    );

    RETURN QUERY
    SELECT
        v_run.run_id,
        v_run.rule_name,
        v_run.violation_count,
        impact.affected_dataset,
        impact.dependency_depth
    FROM monitoring.get_downstream_impact(
        v_schema_name,
        v_table_name
    ) impact;
END;
$$;



-- EXAMPLE


SELECT *
FROM monitoring.get_downstream_impact(
    'raw',
    'orders'
);
