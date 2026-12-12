"""Read-only views of Demo Lab results, loaded from `datadoc_demo`.

Reuses the dashboard repository (same SELECTs, same SQL guard) on the demo
database's read-only pool, so the Demo Lab shows real PostgreSQL outputs.
"""

from typing import Any, Dict, List, Optional

from dashboard import repository as repo
from dashboard.db import fetch_all, fetch_one, using_pool
from demo_lab import db as demo_db

SQL_SCENARIO_RUNS = """
    SELECT demo_run_id, scenario_code, status, fault_details, monitoring_run_id, observation_id,
           anomaly_result, case_id, error_message, started_at, completed_at
    FROM demo_lab.scenario_runs
    ORDER BY demo_run_id DESC
    LIMIT %(limit)s
"""

SQL_SCENARIO_RUN = """
    SELECT demo_run_id, scenario_code, status, fault_details, monitoring_run_id, observation_id,
           anomaly_result, case_id, error_message, started_at, completed_at
    FROM demo_lab.scenario_runs
    WHERE demo_run_id = %(id)s
"""

SQL_ENVIRONMENT = """
    SELECT
        current_database() AS database,
        (SELECT value FROM demo_lab.environment WHERE key = 'ENVIRONMENT') AS environment,
        (SELECT value FROM demo_lab.environment WHERE key = 'SOURCE_DATABASE') AS source_database,
        (SELECT value FROM demo_lab.environment WHERE key = 'BASELINE_CREATED_AT') AS baseline_created_at,
        (SELECT COUNT(*) FROM demo_lab.scenario_runs) AS scenario_runs,
        (SELECT COUNT(*) FROM (SELECT order_id FROM raw.orders WHERE order_id IS NOT NULL
                               GROUP BY order_id HAVING COUNT(*) > 1) d) AS duplicate_order_keys,
        (SELECT COUNT(*) FROM raw.orders WHERE customer_id = 'DATADOC_FAULT_CUSTOMER_999') AS fault_customer_rows,
        (SELECT COUNT(*) FROM raw.order_payments WHERE order_id = 'DATADOC_FAULT_ORDER_999') AS fault_payment_rows,
        (SELECT COUNT(*) FROM monitoring.metric_observations WHERE notes = 'Demo Lab: injected batch-size drop') AS fault_observations,
        (SELECT COUNT(*) FROM monitoring.rule_runs) AS rule_runs,
        (SELECT COUNT(*) FROM monitoring.investigation_cases) AS investigation_cases,
        (SELECT COUNT(*) FROM raw.orders) AS raw_orders
"""

SQL_ANOMALY_FOR_OBSERVATION = """
    SELECT anomaly_id, observation_id, baseline_id, metric_name, source_table, observed_value,
           expected_mean, z_score, anomaly_type, detected_at
    FROM monitoring.metric_anomalies
    WHERE observation_id = %(id)s
"""


SQL_FIX_TABLE_EXISTS = "SELECT to_regclass('demo_lab.scenario_fixes') IS NOT NULL AS present"
SQL_FIX = """
    SELECT demo_run_id, fix_action, restored_rows, verify_run_id, verify_status, verify_violations,
           diagnostic_after, fixed_at
    FROM demo_lab.scenario_fixes
    WHERE demo_run_id = %(id)s
"""


def _fix(demo_run_id: int) -> Optional[Dict[str, Any]]:
    """Fix-and-verify result for a run, or None (table created on first fix)."""
    if not (fetch_one(SQL_FIX_TABLE_EXISTS) or {}).get("present"):
        return None
    fx = fetch_one(SQL_FIX, {"id": demo_run_id})
    if not fx:
        return None
    vid = fx.get("verify_run_id")
    fx["verify_run"] = repo.run(vid) if vid else None
    fx["verify_violations_rows"] = repo.violations(run_id=vid, limit=50) if vid else None
    return fx


def environment() -> Dict[str, Any]:
    with using_pool(demo_db.read_pool()):
        return fetch_one(SQL_ENVIRONMENT) or {}


def scenario_runs(limit: int = 50) -> List[Dict[str, Any]]:
    with using_pool(demo_db.read_pool()):
        return fetch_all(SQL_SCENARIO_RUNS, {"limit": limit})


def scenario_run_detail(demo_run_id: int) -> Optional[Dict[str, Any]]:
    with using_pool(demo_db.read_pool()):
        run = fetch_one(SQL_SCENARIO_RUN, {"id": demo_run_id})
        if not run:
            return None
        out: Dict[str, Any] = {"demo_run": run, "monitoring": None, "anomaly": None, "investigation": None,
                               "fix": _fix(demo_run_id)}
        if run.get("monitoring_run_id"):
            rid = run["monitoring_run_id"]
            rr = repo.run(rid)
            out["monitoring"] = {
                "run": rr,
                "rule": repo.rule_detail(rr["rule_id"]) if rr and rr.get("rule_id") else None,
                "violations": repo.violations(run_id=rid, limit=50),
                "audit": repo.run_audit(run_id=rid),
                "impact": repo.run_impact(rid),
            }
        if run.get("observation_id"):
            oid = run["observation_id"]
            out["anomaly"] = {
                "observation": (repo.observations_by_id([oid]) or [None])[0],
                "result": run.get("anomaly_result"),
                "anomaly": fetch_one(SQL_ANOMALY_FOR_OBSERVATION, {"id": oid}),
                "baseline": next((b for b in repo.baselines() if b["metric_name"] == "practice_batch_row_count"), None),
                "series": repo.observations("practice_batch_row_count", "raw.orders"),
            }
        if run.get("case_id"):
            cid = run["case_id"]
            out["investigation"] = {
                "case": repo.case(cid),
                "report": repo.case_report(cid),
                "hypotheses": repo.case_hypotheses(cid),
                "evidence": repo.case_evidence(cid),
            }
        return out


# ---------------------------------------------------------------- "before the fault" preview
# Read-only SELECTs that pick the SAME target rows as the scenario SQL in scenarios.py,
# so the page can show the real record before the fault is introduced. They run on the
# read-only demo pool through fetch_one/fetch_all (SELECT-only guard).

SQL_PREVIEW_DUP_IDS = """
    SELECT MIN(order_id)::TEXT AS duplicate_id, MAX(order_id)::TEXT AS original_id
    FROM raw.orders WHERE order_id IS NOT NULL
"""
SQL_PREVIEW_ORDER = """
    SELECT order_id, customer_id, order_status, order_purchase_timestamp
    FROM raw.orders WHERE order_id = %(order_id)s LIMIT 1
"""
SQL_PREVIEW_ORDER_ID_COUNT = "SELECT COUNT(*) AS n FROM raw.orders WHERE order_id = %(order_id)s"
SQL_PREVIEW_MIN_ORDER = "SELECT MIN(order_id)::TEXT AS order_id FROM raw.orders"
SQL_PREVIEW_CUSTOMER_EXISTS = """
    SELECT EXISTS (SELECT 1 FROM core.customers WHERE customer_id = %(customer_id)s) AS in_core,
           EXISTS (SELECT 1 FROM raw.customers WHERE customer_id = %(customer_id)s) AS in_raw
"""
SQL_PREVIEW_PAYMENT = """
    SELECT order_id, payment_sequential, payment_type, payment_installments, payment_value
    FROM raw.order_payments
    WHERE ctid = (SELECT ctid FROM raw.order_payments
                  WHERE order_id <> 'DATADOC_FAULT_ORDER_999' LIMIT 1)
"""
SQL_PREVIEW_ORDER_EXISTS = "SELECT EXISTS (SELECT 1 FROM raw.orders WHERE order_id = %(order_id)s) AS exists"
SQL_PREVIEW_BASELINE = """
    SELECT metric_name, source_table, mean_value, stddev_value, min_value, max_value, sample_count, calculated_at
    FROM monitoring.metric_baselines
    WHERE metric_name = 'practice_batch_row_count' AND source_table = 'raw.orders'
    ORDER BY calculated_at DESC LIMIT 1
"""


def _check(label: str, value: Any) -> Dict[str, Any]:
    return {"label": label, "value": value}


def scenario_preview(code: str) -> Dict[str, Any]:
    """The current demo record (or baseline) that the scenario will change. Read-only."""
    with using_pool(demo_db.read_pool()):
        if code == "DUPLICATE_ORDER":
            ids = fetch_one(SQL_PREVIEW_DUP_IDS) or {}
            rec = fetch_one(SQL_PREVIEW_ORDER, {"order_id": ids.get("original_id")})
            n_dup = (fetch_one(SQL_PREVIEW_ORDER_ID_COUNT, {"order_id": ids.get("duplicate_id")}) or {}).get("n")
            return {"table": "raw.orders", "record": rec, "field": "order_id", "new_value": ids.get("duplicate_id"),
                    "checks": [_check(f"Rows with order_id {ids.get('duplicate_id')}", n_dup)]}
        if code == "MISSING_CUSTOMER":
            oid = (fetch_one(SQL_PREVIEW_MIN_ORDER) or {}).get("order_id")
            rec = fetch_one(SQL_PREVIEW_ORDER, {"order_id": oid})
            ex = fetch_one(SQL_PREVIEW_CUSTOMER_EXISTS, {"customer_id": (rec or {}).get("customer_id")}) or {}
            return {"table": "raw.orders", "record": rec, "field": "customer_id", "new_value": "DATADOC_FAULT_CUSTOMER_999",
                    "checks": [_check("Customer exists in core.customers", ex.get("in_core")),
                               _check("Customer exists in raw.customers", ex.get("in_raw"))]}
        if code == "ORPHAN_PAYMENT":
            rec = fetch_one(SQL_PREVIEW_PAYMENT)
            ex = fetch_one(SQL_PREVIEW_ORDER_EXISTS, {"order_id": (rec or {}).get("order_id")}) or {}
            return {"table": "raw.order_payments", "record": rec, "field": "order_id", "new_value": "DATADOC_FAULT_ORDER_999",
                    "checks": [_check("Order exists in raw.orders", ex.get("exists"))]}
        if code == "METRIC_ANOMALY":
            b = fetch_one(SQL_PREVIEW_BASELINE)
            return {"table": "monitoring.metric_baselines", "record": b, "field": "metric_value", "new_value": 40000,
                    "checks": [_check("Observations in baseline", (b or {}).get("sample_count"))]}
        raise ValueError(f"Unknown scenario {code}")
