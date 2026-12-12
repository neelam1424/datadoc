"""All SQL used by the dashboard. Every statement is a constant, parameterised SELECT.

No business logic is re-implemented here: values come straight from the
existing Module 01–08 tables, views and verified STABLE functions.
"""

from datetime import date
from typing import Any, Dict, List, Optional

from dashboard.db import fetch_all, fetch_one

# Exposed for tests: every statement in this module must pass the SQL guard.
QUERIES: Dict[str, str] = {}


def _q(name: str, sql: str) -> str:
    QUERIES[name] = sql
    return sql


# --------------------------------------------------------------------------- overview

SQL_OVERVIEW_COUNTS = _q(
    "overview_counts",
    """
    SELECT
        (SELECT COUNT(*) FROM (
            SELECT source_table FROM monitoring.rule_runs
            UNION
            SELECT format('%%I.%%I', schema_name, table_name) FROM monitoring.data_contracts
        ) d) AS monitored_datasets,
        (SELECT COUNT(*) FROM monitoring.lineage_nodes) AS lineage_datasets,
        (SELECT COUNT(*) FROM monitoring.data_contracts) AS total_contracts,
        (SELECT COUNT(*) FROM monitoring.data_contracts WHERE is_active) AS active_contracts,
        (SELECT COUNT(*) FROM monitoring.contract_rules) AS total_rules,
        (SELECT COUNT(*) FROM monitoring.contract_rules WHERE is_active) AS active_rules,
        (SELECT COUNT(*) FROM monitoring.rule_runs) AS total_runs,
        (SELECT COUNT(*) FROM monitoring.rule_runs WHERE status = 'PASS') AS passed_runs,
        (SELECT COUNT(*) FROM monitoring.rule_runs WHERE status = 'FAIL') AS failed_runs,
        (SELECT COUNT(*) FROM monitoring.rule_runs WHERE status = 'ERROR') AS error_runs,
        (SELECT COUNT(*) FROM monitoring.rule_runs WHERE status = 'RUNNING') AS running_runs,
        (SELECT COALESCE(SUM(violation_count), 0) FROM monitoring.rule_runs) AS recorded_violation_count,
        (SELECT COUNT(*) FROM monitoring.rule_violations) AS stored_violation_records,
        (SELECT COUNT(*) FROM monitoring.rejected_records) AS rejected_records,
        (SELECT COUNT(*) FROM monitoring.metric_observations) AS metric_observations,
        (SELECT COUNT(*) FROM monitoring.metric_anomalies) AS recorded_anomalies,
        (SELECT COUNT(*) FROM monitoring.investigation_cases) AS investigation_cases,
        (SELECT MAX(started_at) FROM monitoring.rule_runs) AS last_run_at
    """,
)

# Mirrors calculate_contract_score: latest PASS/FAIL run per rule by run_id DESC.
SQL_LATEST_RULE_STATUS = _q(
    "latest_rule_status",
    """
    SELECT
        cr.rule_id,
        cr.rule_name,
        cr.rule_type,
        cr.column_name,
        cr.severity,
        cr.is_active,
        dc.contract_id,
        dc.contract_name,
        format('%%I.%%I', dc.schema_name, dc.table_name) AS dataset,
        lr.run_id AS latest_run_id,
        lr.status AS latest_status,
        lr.violation_count AS latest_violation_count,
        lr.started_at AS latest_started_at,
        lr.completed_at AS latest_completed_at
    FROM monitoring.contract_rules cr
    JOIN monitoring.data_contracts dc
        ON dc.contract_id = cr.contract_id
    LEFT JOIN LATERAL (
        SELECT rr.run_id, rr.status, rr.violation_count, rr.started_at, rr.completed_at
        FROM monitoring.rule_runs rr
        WHERE rr.rule_name = cr.rule_name
          AND rr.source_table = format('%%I.%%I', dc.schema_name, dc.table_name)
          AND rr.status IN ('PASS', 'FAIL')
        ORDER BY rr.run_id DESC
        LIMIT 1
    ) lr ON TRUE
    WHERE (%(contract_id)s::bigint IS NULL OR dc.contract_id = %(contract_id)s::bigint)
    ORDER BY dc.contract_id, cr.rule_id
    """,
)

SQL_LATEST_SCORES = _q(
    "latest_scores",
    """
    SELECT
        s.score_id,
        s.contract_id,
        c.contract_name,
        s.total_rules,
        s.passed_rules,
        s.failed_rules,
        s.quality_score,
        s.calculated_at
    FROM monitoring.quality_scores s
    JOIN monitoring.data_contracts c
        ON c.contract_id = s.contract_id
    WHERE (%(contract_id)s::bigint IS NULL OR s.contract_id = %(contract_id)s::bigint)
    ORDER BY s.calculated_at DESC, s.score_id DESC
    LIMIT %(limit)s
    """,
)

SQL_RUN_TIMELINE = _q(
    "run_timeline",
    """
    SELECT
        started_at::date AS run_date,
        COUNT(*) AS total_runs,
        COUNT(*) FILTER (WHERE status = 'PASS') AS passed_runs,
        COUNT(*) FILTER (WHERE status = 'FAIL') AS failed_runs,
        COUNT(*) FILTER (WHERE status = 'ERROR') AS error_runs,
        COALESCE(SUM(violation_count), 0) AS recorded_violations
    FROM monitoring.rule_runs
    GROUP BY started_at::date
    ORDER BY run_date
    """,
)

# --------------------------------------------------------------------------- quality

SQL_CONTRACTS = _q(
    "contracts",
    """
    SELECT
        dc.contract_id,
        dc.contract_name,
        dc.schema_name,
        dc.table_name,
        format('%%I.%%I', dc.schema_name, dc.table_name) AS dataset,
        dc.description,
        dc.is_active,
        dc.created_at,
        (SELECT COUNT(*) FROM monitoring.contract_rules r WHERE r.contract_id = dc.contract_id) AS rule_count
    FROM monitoring.data_contracts dc
    ORDER BY dc.contract_id
    """,
)

SQL_CONTRACT = _q(
    "contract",
    """
    SELECT
        dc.contract_id, dc.contract_name, dc.schema_name, dc.table_name,
        format('%%I.%%I', dc.schema_name, dc.table_name) AS dataset,
        dc.description, dc.is_active, dc.created_at
    FROM monitoring.data_contracts dc
    WHERE dc.contract_id = %(contract_id)s
    """,
)

SQL_RULES = _q(
    "rules",
    """
    SELECT
        cr.rule_id, cr.contract_id, dc.contract_name, cr.rule_name, cr.rule_type,
        cr.column_name, cr.rule_parameters, cr.severity, cr.is_active
    FROM monitoring.contract_rules cr
    JOIN monitoring.data_contracts dc ON dc.contract_id = cr.contract_id
    WHERE (%(contract_id)s::bigint IS NULL OR cr.contract_id = %(contract_id)s::bigint)
    ORDER BY cr.contract_id, cr.rule_id
    """,
)

_RUNS_FROM = """
    FROM monitoring.rule_runs rr
    LEFT JOIN (
        SELECT
            cr.rule_id, cr.rule_name, cr.rule_type, cr.severity,
            dc.contract_id, dc.contract_name,
            format('%%I.%%I', dc.schema_name, dc.table_name) AS dataset
        FROM monitoring.contract_rules cr
        JOIN monitoring.data_contracts dc ON dc.contract_id = cr.contract_id
    ) r
        ON r.rule_name = rr.rule_name
       AND r.dataset = rr.source_table
"""

SQL_RUNS = _q(
    "runs",
    """
    SELECT
        rr.run_id,
        rr.rule_name,
        rr.source_table,
        rr.status,
        rr.violation_count,
        rr.started_at,
        rr.completed_at,
        rr.error_message,
        r.rule_id,
        r.rule_type,
        r.severity,
        r.contract_id,
        r.contract_name,
        (SELECT COUNT(*) FROM monitoring.rule_violations v WHERE v.run_id = rr.run_id) AS stored_violation_records,
        COUNT(*) OVER () AS total_count
    """
    + _RUNS_FROM
    + """
    WHERE (%(status)s::text IS NULL OR rr.status = %(status)s::text)
      AND (%(rule_name)s::text IS NULL OR rr.rule_name = %(rule_name)s::text)
      AND (%(source_table)s::text IS NULL OR rr.source_table = %(source_table)s::text)
      AND (%(severity)s::text IS NULL OR r.severity = %(severity)s::text)
      AND (%(contract_id)s::bigint IS NULL OR r.contract_id = %(contract_id)s::bigint)
      AND (%(date_from)s::date IS NULL OR rr.started_at >= %(date_from)s::date)
      AND (%(date_to)s::date IS NULL OR rr.started_at < (%(date_to)s::date + 1))
      AND (%(search)s::text IS NULL
           OR rr.rule_name ILIKE '%%' || %(search)s::text || '%%'
           OR rr.source_table ILIKE '%%' || %(search)s::text || '%%'
           OR rr.run_id::text = %(search)s::text)
    ORDER BY rr.run_id DESC
    LIMIT %(limit)s OFFSET %(offset)s
    """,
)

SQL_RUN = _q(
    "run",
    """
    SELECT
        rr.run_id, rr.rule_name, rr.source_table, rr.status, rr.violation_count,
        rr.started_at, rr.completed_at, rr.error_message,
        r.rule_id, r.rule_type, r.severity, r.contract_id, r.contract_name,
        (SELECT COUNT(*) FROM monitoring.rule_violations v WHERE v.run_id = rr.run_id) AS stored_violation_records
    """
    + _RUNS_FROM
    + """
    WHERE rr.run_id = %(run_id)s
    """,
)

SQL_RUN_RULE_DETAIL = _q(
    "run_rule_detail",
    """
    SELECT cr.rule_id, cr.rule_name, cr.rule_type, cr.column_name, cr.rule_parameters, cr.severity
    FROM monitoring.contract_rules cr
    WHERE cr.rule_id = %(rule_id)s
    """,
)

SQL_VIOLATIONS = _q(
    "violations",
    """
    SELECT
        v.violation_id, v.run_id, rr.rule_name, rr.source_table, v.record_key,
        v.violation_type, v.violation_details, v.detected_at,
        COUNT(*) OVER () AS total_count
    FROM monitoring.rule_violations v
    JOIN monitoring.rule_runs rr ON rr.run_id = v.run_id
    WHERE (%(run_id)s::bigint IS NULL OR v.run_id = %(run_id)s::bigint)
      AND (%(violation_type)s::text IS NULL OR v.violation_type = %(violation_type)s::text)
      AND (%(search)s::text IS NULL OR v.record_key ILIKE '%%' || %(search)s::text || '%%')
    ORDER BY v.violation_id DESC
    LIMIT %(limit)s OFFSET %(offset)s
    """,
)

SQL_RUN_AUDIT = _q(
    "run_audit",
    """
    SELECT audit_id, run_id, old_status, new_status, changed_at, changed_by
    FROM monitoring.rule_run_audit
    WHERE (%(run_id)s::bigint IS NULL OR run_id = %(run_id)s::bigint)
    ORDER BY audit_id DESC
    LIMIT %(limit)s
    """,
)

SQL_RUN_IMPACT = _q(
    "run_impact",
    """
    SELECT run_id, rule_name, violation_count, affected_dataset, dependency_depth
    FROM monitoring.get_rule_run_impact(%(run_id)s)
    """,
)

SQL_FILTER_OPTIONS = _q(
    "filter_options",
    """
    SELECT
        (SELECT COALESCE(jsonb_agg(DISTINCT rule_name), '[]'::jsonb) FROM monitoring.rule_runs) AS rule_names,
        (SELECT COALESCE(jsonb_agg(DISTINCT source_table), '[]'::jsonb) FROM monitoring.rule_runs) AS source_tables,
        (SELECT COALESCE(jsonb_agg(DISTINCT status), '[]'::jsonb) FROM monitoring.rule_runs) AS statuses,
        (SELECT COALESCE(jsonb_agg(DISTINCT severity), '[]'::jsonb) FROM monitoring.contract_rules) AS severities,
        (SELECT COALESCE(jsonb_agg(jsonb_build_object('contract_id', contract_id, 'contract_name', contract_name)
                 ORDER BY contract_id), '[]'::jsonb) FROM monitoring.data_contracts) AS contracts,
        (SELECT COALESCE(jsonb_agg(DISTINCT violation_type), '[]'::jsonb) FROM monitoring.rule_violations) AS violation_types
    """,
)

# --------------------------------------------------------------------------- analytics

# Totals are sums of the existing analytics.daily_kpis columns.
SQL_ANALYTICS_TOTALS = _q(
    "analytics_totals",
    """
    SELECT
        COALESCE(SUM(total_orders), 0) AS total_orders,
        COALESCE(SUM(delivered_orders), 0) AS delivered_orders,
        COALESCE(SUM(canceled_orders), 0) AS canceled_orders,
        COALESCE(SUM(revenue), 0) AS revenue,
        MIN(order_date) AS first_order_date,
        MAX(order_date) AS last_order_date,
        COUNT(*) AS days
    FROM analytics.daily_kpis
    WHERE (%(date_from)s::date IS NULL OR order_date >= %(date_from)s::date)
      AND (%(date_to)s::date IS NULL OR order_date <= %(date_to)s::date)
    """,
)

# Same expression as analytics.daily_kpis.average_order_value, at whole-period grain.
SQL_ANALYTICS_AOV = _q(
    "analytics_aov",
    """
    SELECT
        ROUND(AVG(total_payment) FILTER (WHERE order_status = 'delivered'), 2) AS average_order_value
    FROM analytics.order_summary
    WHERE order_purchase_timestamp IS NOT NULL
      AND (%(date_from)s::date IS NULL OR order_purchase_timestamp::date >= %(date_from)s::date)
      AND (%(date_to)s::date IS NULL OR order_purchase_timestamp::date <= %(date_to)s::date)
    """,
)

SQL_DAILY_KPIS = _q(
    "daily_kpis",
    """
    SELECT order_date, total_orders, delivered_orders, canceled_orders,
           customer_records, revenue, average_order_value
    FROM analytics.daily_kpis
    WHERE (%(date_from)s::date IS NULL OR order_date >= %(date_from)s::date)
      AND (%(date_to)s::date IS NULL OR order_date <= %(date_to)s::date)
    ORDER BY order_date
    """,
)

SQL_STATUS_DISTRIBUTION = _q(
    "status_distribution",
    """
    SELECT order_status, COUNT(*) AS orders
    FROM analytics.order_summary
    WHERE (%(date_from)s::date IS NULL OR order_purchase_timestamp::date >= %(date_from)s::date)
      AND (%(date_to)s::date IS NULL OR order_purchase_timestamp::date <= %(date_to)s::date)
    GROUP BY order_status
    ORDER BY orders DESC
    """,
)

SQL_MONTHLY_REVENUE = _q(
    "monthly_revenue",
    """
    SELECT month, total_orders, delivered_orders, revenue
    FROM analytics.monthly_revenue_mv
    ORDER BY month
    """,
)

# --------------------------------------------------------------------------- lineage

SQL_LINEAGE_NODES = _q(
    "lineage_nodes",
    """
    SELECT node_id, schema_name, object_name, schema_name || '.' || object_name AS dataset,
           object_type, description
    FROM monitoring.lineage_nodes
    ORDER BY node_id
    """,
)

SQL_LINEAGE_EDGES = _q(
    "lineage_edges",
    """
    SELECT edge_id, upstream_node_id, downstream_node_id, relationship_type
    FROM monitoring.lineage_edges
    ORDER BY edge_id
    """,
)

SQL_LINEAGE_NODE = _q(
    "lineage_node",
    """
    SELECT node_id, schema_name, object_name, schema_name || '.' || object_name AS dataset,
           object_type, description
    FROM monitoring.lineage_nodes
    WHERE schema_name = %(schema_name)s AND object_name = %(object_name)s
    """,
)

SQL_DOWNSTREAM = _q(
    "downstream",
    """
    SELECT affected_dataset, dependency_depth
    FROM monitoring.get_downstream_impact(%(schema_name)s, %(object_name)s)
    """,
)

SQL_UPSTREAM = _q(
    "upstream",
    """
    SELECT source_dataset, dependency_depth
    FROM monitoring.get_upstream_lineage(%(schema_name)s, %(object_name)s)
    """,
)

SQL_DATASET_RUNS = _q(
    "dataset_runs",
    """
    SELECT run_id, rule_name, status, violation_count, started_at
    FROM monitoring.rule_runs
    WHERE source_table = %(dataset)s
    ORDER BY run_id DESC
    LIMIT %(limit)s
    """,
)

# --------------------------------------------------------------------------- anomalies

SQL_OBSERVATIONS = _q(
    "observations",
    """
    SELECT
        o.observation_id, o.metric_name, o.source_table, o.metric_value, o.observed_at,
        o.observation_type, o.notes,
        a.anomaly_id, a.z_score, a.anomaly_type
    FROM monitoring.metric_observations o
    LEFT JOIN monitoring.metric_anomalies a ON a.observation_id = o.observation_id
    WHERE (%(metric_name)s::text IS NULL OR o.metric_name = %(metric_name)s::text)
      AND (%(source_table)s::text IS NULL OR o.source_table = %(source_table)s::text)
    ORDER BY o.metric_name, o.observed_at
    """,
)

SQL_BASELINES = _q(
    "baselines",
    """
    SELECT baseline_id, metric_name, source_table, mean_value, stddev_value, min_value,
           max_value, sample_count, calculated_at
    FROM monitoring.metric_baselines
    ORDER BY metric_name, source_table
    """,
)

SQL_ANOMALIES = _q(
    "anomalies",
    """
    SELECT
        a.anomaly_id, a.observation_id, a.baseline_id, a.metric_name, a.source_table,
        a.observed_value, a.expected_mean, a.z_score, a.anomaly_type, a.detected_at,
        o.observed_at, o.observation_type, o.notes,
        b.stddev_value AS baseline_stddev, b.sample_count AS baseline_sample_count
    FROM monitoring.metric_anomalies a
    LEFT JOIN monitoring.metric_observations o ON o.observation_id = a.observation_id
    LEFT JOIN monitoring.metric_baselines b ON b.baseline_id = a.baseline_id
    ORDER BY a.detected_at DESC
    LIMIT %(limit)s
    """,
)

SQL_ANOMALY = _q(
    "anomaly",
    """
    SELECT
        a.anomaly_id, a.observation_id, a.baseline_id, a.metric_name, a.source_table,
        a.observed_value, a.expected_mean, a.z_score, a.anomaly_type, a.detected_at,
        o.observed_at, o.observation_type, o.notes
    FROM monitoring.metric_anomalies a
    LEFT JOIN monitoring.metric_observations o ON o.observation_id = a.observation_id
    WHERE a.anomaly_id = %(anomaly_id)s
    """,
)

SQL_OBSERVATIONS_BY_ID = _q(
    "observations_by_id",
    """
    SELECT o.observation_id, o.metric_name, o.source_table, o.metric_value, o.observed_at,
           o.observation_type, o.notes
    FROM monitoring.metric_observations o
    WHERE o.observation_id = ANY(%(ids)s::bigint[])
    ORDER BY o.observation_id
    """,
)

# --------------------------------------------------------------------------- investigations

SQL_CASES = _q(
    "cases",
    """
    SELECT
        c.case_id, c.run_id, c.investigation_type, c.source_table, c.status,
        c.root_cause_category, c.summary, c.created_at, c.completed_at,
        (SELECT COUNT(*) FROM monitoring.investigation_hypotheses h WHERE h.case_id = c.case_id) AS hypothesis_count,
        (SELECT COUNT(*) FROM monitoring.investigation_hypotheses h WHERE h.case_id = c.case_id AND h.result = 'SUPPORTED') AS supported_count,
        (SELECT COUNT(*) FROM monitoring.investigation_hypotheses h WHERE h.case_id = c.case_id AND h.result = 'INCONCLUSIVE') AS inconclusive_count,
        (SELECT COUNT(*) FROM monitoring.investigation_evidence e WHERE e.case_id = c.case_id) AS evidence_count
    FROM monitoring.investigation_cases c
    WHERE (%(status)s::text IS NULL OR c.status = %(status)s::text)
      AND (%(investigation_type)s::text IS NULL OR c.investigation_type = %(investigation_type)s::text)
    ORDER BY c.case_id DESC
    LIMIT %(limit)s OFFSET %(offset)s
    """,
)

SQL_CASE = _q(
    "case",
    """
    SELECT case_id, run_id, investigation_type, source_table, status, root_cause_category,
           summary, created_at, completed_at
    FROM monitoring.investigation_cases
    WHERE case_id = %(case_id)s
    """,
)

SQL_CASE_REPORT = _q(
    "case_report",
    """
    SELECT monitoring.get_investigation_report(%(case_id)s) AS report
    """,
)

SQL_CASE_HYPOTHESES = _q(
    "case_hypotheses",
    """
    SELECT hypothesis_id, case_id, hypothesis_code, hypothesis_description, result, evaluated_at
    FROM monitoring.investigation_hypotheses
    WHERE case_id = %(case_id)s
    ORDER BY hypothesis_id
    """,
)

SQL_CASE_EVIDENCE = _q(
    "case_evidence",
    """
    SELECT evidence_id, case_id, hypothesis_id, evidence_type, source_table, record_key,
           evidence_data, collected_at
    FROM monitoring.investigation_evidence
    WHERE case_id = %(case_id)s
    ORDER BY evidence_id
    """,
)

SQL_CASES_FOR_OBSERVATIONS = _q(
    "cases_for_observations",
    """
    SELECT DISTINCT e.case_id
    FROM monitoring.investigation_evidence e
    WHERE (e.evidence_data ->> 'observation_id') ~ '^[0-9]+$'
      AND (e.evidence_data ->> 'observation_id')::bigint = ANY(%(ids)s::bigint[])
    ORDER BY e.case_id
    """,
)

SQL_TABLE_COUNTS = _q(
    "table_counts",
    """
    SELECT
        (SELECT COUNT(*) FROM monitoring.rule_runs) AS rule_runs,
        (SELECT COUNT(*) FROM monitoring.rule_violations) AS rule_violations,
        (SELECT COUNT(*) FROM monitoring.rule_run_audit) AS rule_run_audit,
        (SELECT COUNT(*) FROM monitoring.quality_scores) AS quality_scores,
        (SELECT COUNT(*) FROM monitoring.metric_observations) AS metric_observations,
        (SELECT COUNT(*) FROM monitoring.metric_baselines) AS metric_baselines,
        (SELECT COUNT(*) FROM monitoring.metric_anomalies) AS metric_anomalies,
        (SELECT COUNT(*) FROM monitoring.investigation_cases) AS investigation_cases,
        (SELECT COUNT(*) FROM monitoring.investigation_hypotheses) AS investigation_hypotheses,
        (SELECT COUNT(*) FROM monitoring.investigation_evidence) AS investigation_evidence,
        (SELECT COUNT(*) FROM monitoring.lineage_nodes) AS lineage_nodes,
        (SELECT COUNT(*) FROM monitoring.lineage_edges) AS lineage_edges,
        (SELECT COUNT(*) FROM monitoring.data_contracts) AS data_contracts,
        (SELECT COUNT(*) FROM monitoring.contract_rules) AS contract_rules,
        (SELECT COUNT(*) FROM raw.orders) AS raw_orders,
        (SELECT COUNT(*) FROM core.orders) AS core_orders
    """,
)


# =========================================================================== functions


def overview_counts() -> Dict[str, Any]:
    return fetch_one(SQL_OVERVIEW_COUNTS) or {}


def latest_rule_status(contract_id: Optional[int] = None) -> List[Dict[str, Any]]:
    return fetch_all(SQL_LATEST_RULE_STATUS, {"contract_id": contract_id})


def latest_scores(contract_id: Optional[int] = None, limit: int = 50) -> List[Dict[str, Any]]:
    return fetch_all(SQL_LATEST_SCORES, {"contract_id": contract_id, "limit": limit})


def run_timeline() -> List[Dict[str, Any]]:
    return fetch_all(SQL_RUN_TIMELINE)


def contracts() -> List[Dict[str, Any]]:
    return fetch_all(SQL_CONTRACTS)


def contract(contract_id: int) -> Optional[Dict[str, Any]]:
    return fetch_one(SQL_CONTRACT, {"contract_id": contract_id})


def rules(contract_id: Optional[int] = None) -> List[Dict[str, Any]]:
    return fetch_all(SQL_RULES, {"contract_id": contract_id})


def runs(
    *,
    status: Optional[str] = None,
    rule_name: Optional[str] = None,
    source_table: Optional[str] = None,
    severity: Optional[str] = None,
    contract_id: Optional[int] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    search: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> List[Dict[str, Any]]:
    return fetch_all(
        SQL_RUNS,
        {
            "status": status,
            "rule_name": rule_name,
            "source_table": source_table,
            "severity": severity,
            "contract_id": contract_id,
            "date_from": date_from,
            "date_to": date_to,
            "search": search,
            "limit": limit,
            "offset": offset,
        },
    )


def run(run_id: int) -> Optional[Dict[str, Any]]:
    return fetch_one(SQL_RUN, {"run_id": run_id})


def rule_detail(rule_id: int) -> Optional[Dict[str, Any]]:
    return fetch_one(SQL_RUN_RULE_DETAIL, {"rule_id": rule_id})


def violations(
    *,
    run_id: Optional[int] = None,
    violation_type: Optional[str] = None,
    search: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> List[Dict[str, Any]]:
    return fetch_all(
        SQL_VIOLATIONS,
        {
            "run_id": run_id,
            "violation_type": violation_type,
            "search": search,
            "limit": limit,
            "offset": offset,
        },
    )


def run_audit(run_id: Optional[int] = None, limit: int = 100) -> List[Dict[str, Any]]:
    return fetch_all(SQL_RUN_AUDIT, {"run_id": run_id, "limit": limit})


def run_impact(run_id: int) -> List[Dict[str, Any]]:
    return fetch_all(SQL_RUN_IMPACT, {"run_id": run_id})


def filter_options() -> Dict[str, Any]:
    return fetch_one(SQL_FILTER_OPTIONS) or {}


def analytics_totals(date_from: Optional[date], date_to: Optional[date]) -> Dict[str, Any]:
    params = {"date_from": date_from, "date_to": date_to}
    totals = fetch_one(SQL_ANALYTICS_TOTALS, params) or {}
    aov = fetch_one(SQL_ANALYTICS_AOV, params) or {}
    return {**totals, "average_order_value": aov.get("average_order_value")}


def daily_kpis(date_from: Optional[date], date_to: Optional[date]) -> List[Dict[str, Any]]:
    return fetch_all(SQL_DAILY_KPIS, {"date_from": date_from, "date_to": date_to})


def status_distribution(date_from: Optional[date], date_to: Optional[date]) -> List[Dict[str, Any]]:
    return fetch_all(SQL_STATUS_DISTRIBUTION, {"date_from": date_from, "date_to": date_to})


def monthly_revenue() -> List[Dict[str, Any]]:
    return fetch_all(SQL_MONTHLY_REVENUE)


def lineage_nodes() -> List[Dict[str, Any]]:
    return fetch_all(SQL_LINEAGE_NODES)


def lineage_edges() -> List[Dict[str, Any]]:
    return fetch_all(SQL_LINEAGE_EDGES)


def lineage_node(schema_name: str, object_name: str) -> Optional[Dict[str, Any]]:
    return fetch_one(SQL_LINEAGE_NODE, {"schema_name": schema_name, "object_name": object_name})


def downstream(schema_name: str, object_name: str) -> List[Dict[str, Any]]:
    return fetch_all(SQL_DOWNSTREAM, {"schema_name": schema_name, "object_name": object_name})


def upstream(schema_name: str, object_name: str) -> List[Dict[str, Any]]:
    return fetch_all(SQL_UPSTREAM, {"schema_name": schema_name, "object_name": object_name})


def dataset_runs(dataset: str, limit: int = 20) -> List[Dict[str, Any]]:
    return fetch_all(SQL_DATASET_RUNS, {"dataset": dataset, "limit": limit})


def observations(metric_name: Optional[str] = None, source_table: Optional[str] = None) -> List[Dict[str, Any]]:
    return fetch_all(SQL_OBSERVATIONS, {"metric_name": metric_name, "source_table": source_table})


def observations_by_id(ids: List[int]) -> List[Dict[str, Any]]:
    if not ids:
        return []
    return fetch_all(SQL_OBSERVATIONS_BY_ID, {"ids": ids})


def baselines() -> List[Dict[str, Any]]:
    return fetch_all(SQL_BASELINES)


def anomalies(limit: int = 100) -> List[Dict[str, Any]]:
    return fetch_all(SQL_ANOMALIES, {"limit": limit})


def anomaly(anomaly_id: int) -> Optional[Dict[str, Any]]:
    return fetch_one(SQL_ANOMALY, {"anomaly_id": anomaly_id})


def cases(
    *, status: Optional[str] = None, investigation_type: Optional[str] = None, limit: int = 50, offset: int = 0
) -> List[Dict[str, Any]]:
    return fetch_all(
        SQL_CASES,
        {"status": status, "investigation_type": investigation_type, "limit": limit, "offset": offset},
    )


def case(case_id: int) -> Optional[Dict[str, Any]]:
    return fetch_one(SQL_CASE, {"case_id": case_id})


def case_report(case_id: int) -> Optional[Dict[str, Any]]:
    row = fetch_one(SQL_CASE_REPORT, {"case_id": case_id})
    return row["report"] if row else None


def case_hypotheses(case_id: int) -> List[Dict[str, Any]]:
    return fetch_all(SQL_CASE_HYPOTHESES, {"case_id": case_id})


def case_evidence(case_id: int) -> List[Dict[str, Any]]:
    return fetch_all(SQL_CASE_EVIDENCE, {"case_id": case_id})


def cases_for_observations(ids: List[int]) -> List[int]:
    if not ids:
        return []
    return [r["case_id"] for r in fetch_all(SQL_CASES_FOR_OBSERVATIONS, {"ids": ids})]


def table_counts() -> Dict[str, Any]:
    return fetch_one(SQL_TABLE_COUNTS) or {}
