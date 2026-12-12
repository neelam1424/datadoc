"""Allowlisted fault scenarios for the Demo Lab.

Each scenario mirrors a fault-injection test in database/13_root_cause_tests.sql
(TEST 1-3) and calls the EXISTING monitoring and investigation functions
unchanged. After a run, fix_and_verify() restores the injected value at the
source and re-runs the same rule and diagnostic to prove the fault is gone. Users choose a scenario by code; no SQL is ever accepted as input.
All statements run inside demo_db.demo_transaction(), which is guarded to the
`datadoc_demo` database.
"""

from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional

import psycopg
from psycopg.types.json import Jsonb

from demo_lab import db as demo_db


@dataclass(frozen=True)
class Scenario:
    code: str
    title: str
    description: str
    fault: str
    expected_rule_failure: str
    affected_dataset: str
    functions_called: List[str]
    expected_hypotheses: Dict[str, str]
    source_test: str
    notes: List[str] = field(default_factory=list)


SCENARIOS: Dict[str, Scenario] = {
    "DUPLICATE_ORDER": Scenario(
        code="DUPLICATE_ORDER",
        title="Duplicate order",
        description="Two raw order records end up sharing one order_id, as if a batch were loaded twice.",
        fault="UPDATE raw.orders: the row with MAX(order_id) takes the value of MIN(order_id).",
        expected_rule_failure="order_id_unique (UNIQUE, CRITICAL) on raw.orders",
        affected_dataset="raw.orders",
        functions_called=[
            "monitoring.evaluate_contract_rule(order_id_unique)",
            "monitoring.run_investigation(run_id, 'DUPLICATE_ORDERS')",
            "monitoring.get_investigation_report(case_id)",
        ],
        expected_hypotheses={"RAW_DUPLICATES_EXIST": "SUPPORTED", "INGESTION_CAUSED_DUPLICATES": "INCONCLUSIVE"},
        source_test="13_root_cause_tests.sql TEST 1",
    ),
    "MISSING_CUSTOMER": Scenario(
        code="MISSING_CUSTOMER",
        title="Missing customer reference",
        description="An order points to a customer that does not exist anywhere.",
        fault="UPDATE raw.orders: customer_id = 'DATADOC_FAULT_CUSTOMER_999' for the order with MIN(order_id).",
        expected_rule_failure="customer_reference_valid (FOREIGN_KEY, CRITICAL) on raw.orders",
        affected_dataset="raw.orders",
        functions_called=[
            "monitoring.evaluate_contract_rule(customer_reference_valid)",
            "monitoring.run_investigation(run_id, 'MISSING_CUSTOMERS')",
            "monitoring.get_investigation_report(case_id)",
        ],
        expected_hypotheses={"SOURCE_CUSTOMERS_MISSING": "SUPPORTED"},
        source_test="13_root_cause_tests.sql TEST 2",
    ),
    "ORPHAN_PAYMENT": Scenario(
        code="ORPHAN_PAYMENT",
        title="Orphan payment",
        description="A payment refers to an order that does not exist.",
        fault="UPDATE raw.order_payments: order_id = 'DATADOC_FAULT_ORDER_999' for one payment row.",
        expected_rule_failure="payment_integrity_test (synthetic FAIL run on raw.order_payments)",
        affected_dataset="raw.order_payments",
        functions_called=[
            "monitoring.diagnose_payment_integrity()",
            "INSERT synthetic FAIL run into monitoring.rule_runs (as in your TEST 3)",
            "monitoring.run_investigation(run_id, 'PAYMENT_INTEGRITY')",
            "monitoring.get_investigation_report(case_id)",
        ],
        expected_hypotheses={"RAW_ORPHAN_PAYMENTS": "SUPPORTED"},
        source_test="13_root_cause_tests.sql TEST 3",
        notes=[
            "No contract rule covers raw.order_payments yet, so, exactly like TEST 3, a synthetic FAIL "
            "run is recorded. Its violation_count is the orphan count returned by diagnose_payment_integrity()."
        ],
    ),
    "METRIC_ANOMALY": Scenario(
        code="METRIC_ANOMALY",
        title="Metric anomaly",
        description="A batch arrives with far fewer rows than normal (40,000 vs a baseline of ~100,000).",
        fault="INSERT a SYNTHETIC practice_batch_row_count observation of 40,000 on raw.orders.",
        expected_rule_failure="detect_metric_anomaly returns UNUSUALLY_LOW (|z| > 3)",
        affected_dataset="raw.orders",
        functions_called=[
            "monitoring.detect_metric_anomaly(observation_id)",
            "monitoring.run_metric_investigation(observation_id)",
            "monitoring.get_investigation_report(case_id)",
        ],
        expected_hypotheses={"STATISTICAL_OUTLIER": "SUPPORTED", "REVENUE_ROOT_CAUSE_IDENTIFIED": "INCONCLUSIVE"},
        source_test="retired statistical scenario (not shown in the UI)",
    ),
}


class ScenarioError(RuntimeError):
    pass


# --------------------------------------------------------------------------- fault steps
# Every statement below is fixed text. Values come only from the database itself.

def _rule_run(cur: psycopg.Cursor, rule_name: str) -> int:
    cur.execute(
        """
        SELECT monitoring.evaluate_contract_rule(r.rule_id) AS run_id
        FROM monitoring.contract_rules r
        JOIN monitoring.data_contracts c ON c.contract_id = r.contract_id
        WHERE c.contract_name = 'olist_raw_orders_contract'
          AND r.rule_name = %(rule_name)s
          AND r.is_active = TRUE
        """,
        {"rule_name": rule_name},
    )
    row = cur.fetchone()
    if not row:
        raise ScenarioError(f"Contract rule {rule_name} not found")
    return int(row["run_id"])


def _investigate(cur: psycopg.Cursor, run_id: int, investigation_type: str) -> int:
    cur.execute(
        "SELECT status FROM monitoring.rule_runs WHERE run_id = %(run_id)s", {"run_id": run_id}
    )
    status = cur.fetchone()["status"]
    if status != "FAIL":
        raise ScenarioError(f"Monitoring run {run_id} finished with {status}, so there is nothing to investigate")
    cur.execute(
        "SELECT monitoring.run_investigation(%(run_id)s, %(type)s) AS case_id",
        {"run_id": run_id, "type": investigation_type},
    )
    return int(cur.fetchone()["case_id"])


def _duplicate_order(cur: psycopg.Cursor) -> Dict[str, Any]:
    cur.execute(
        """
        SELECT MIN(order_id)::TEXT AS duplicate_id, MAX(order_id)::TEXT AS original_id
        FROM raw.orders WHERE order_id IS NOT NULL
        """
    )
    ids = cur.fetchone()
    if ids["duplicate_id"] == ids["original_id"]:
        raise ScenarioError("Not enough distinct orders to create a duplicate")
    cur.execute(
        "UPDATE raw.orders SET order_id = %(dup)s WHERE order_id = %(orig)s RETURNING ctid::text AS ctid",
        {"dup": ids["duplicate_id"], "orig": ids["original_id"]},
    )
    changed = [r["ctid"] for r in cur.fetchall()]
    run_id = _rule_run(cur, "order_id_unique")
    case_id = _investigate(cur, run_id, "DUPLICATE_ORDERS")
    return {"fault_details": {"table": "raw.orders", "changed_rows": len(changed), **ids,
                              "fix": {"rows": [{"ctid": c, "original": ids["original_id"]} for c in changed]}},
            "monitoring_run_id": run_id, "case_id": case_id}


def _missing_customer(cur: psycopg.Cursor) -> Dict[str, Any]:
    cur.execute("SELECT MIN(order_id)::TEXT AS order_id FROM raw.orders")
    order_id = cur.fetchone()["order_id"]
    cur.execute(
        "SELECT ctid::text AS ctid, customer_id FROM raw.orders WHERE order_id = %(order_id)s",
        {"order_id": order_id},
    )
    fix_rows = []
    for row in cur.fetchall():
        cur.execute(
            """
            UPDATE raw.orders SET customer_id = 'DATADOC_FAULT_CUSTOMER_999'
            WHERE ctid = %(ctid)s::tid
            RETURNING ctid::text AS ctid
            """,
            {"ctid": row["ctid"]},
        )
        fix_rows.append({"ctid": cur.fetchone()["ctid"], "original": row["customer_id"]})
    run_id = _rule_run(cur, "customer_reference_valid")
    case_id = _investigate(cur, run_id, "MISSING_CUSTOMERS")
    return {"fault_details": {"table": "raw.orders", "order_id": order_id, "changed_rows": len(fix_rows),
                              "customer_id": "DATADOC_FAULT_CUSTOMER_999",
                              "original_customer_id": fix_rows[0]["original"] if fix_rows else None,
                              "fix": {"rows": fix_rows}},
            "monitoring_run_id": run_id, "case_id": case_id}


def _orphan_payment(cur: psycopg.Cursor) -> Dict[str, Any]:
    cur.execute(
        """
        SELECT ctid::text AS ctid, order_id FROM raw.order_payments
        WHERE order_id <> 'DATADOC_FAULT_ORDER_999' LIMIT 1
        """
    )
    target = cur.fetchone()
    cur.execute(
        """
        UPDATE raw.order_payments SET order_id = 'DATADOC_FAULT_ORDER_999'
        WHERE ctid = %(ctid)s::tid
        RETURNING ctid::text AS ctid
        """,
        {"ctid": target["ctid"]},
    )
    changed = [r["ctid"] for r in cur.fetchall()]
    rows = len(changed)
    cur.execute("SELECT monitoring.diagnose_payment_integrity() AS d")
    diagnostic = cur.fetchone()["d"]
    orphans = int(diagnostic.get("raw_orphan_payment_rows", 0))
    cur.execute(
        """
        INSERT INTO monitoring.rule_runs (rule_name, source_table, violation_count, status, completed_at)
        VALUES ('payment_integrity_test', 'raw.order_payments', %(n)s, 'FAIL', NOW())
        RETURNING run_id
        """,
        {"n": orphans},
    )
    run_id = int(cur.fetchone()["run_id"])
    case_id = _investigate(cur, run_id, "PAYMENT_INTEGRITY")
    return {"fault_details": {"table": "raw.order_payments", "changed_rows": rows,
                              "order_id": "DATADOC_FAULT_ORDER_999", "original_order_id": target["order_id"],
                              "diagnostic": diagnostic, "synthetic_run": True,
                              "fix": {"rows": [{"ctid": c, "original": target["order_id"]} for c in changed]}},
            "monitoring_run_id": run_id, "case_id": case_id}


def _metric_anomaly(cur: psycopg.Cursor) -> Dict[str, Any]:
    cur.execute(
        """
        INSERT INTO monitoring.metric_observations
            (metric_name, source_table, metric_value, observation_type, notes)
        VALUES ('practice_batch_row_count', 'raw.orders', 40000, 'SYNTHETIC',
                'Demo Lab: injected batch-size drop')
        RETURNING observation_id
        """
    )
    obs_id = int(cur.fetchone()["observation_id"])
    cur.execute("SELECT monitoring.detect_metric_anomaly(%(id)s) AS result", {"id": obs_id})
    result = cur.fetchone()["result"]
    cur.execute("SELECT monitoring.run_metric_investigation(%(id)s) AS case_id", {"id": obs_id})
    case_id = int(cur.fetchone()["case_id"])
    return {"fault_details": {"table": "monitoring.metric_observations", "metric_value": 40000,
                              "observation_type": "SYNTHETIC"},
            "observation_id": obs_id, "anomaly_result": result, "case_id": case_id}


_STEPS: Dict[str, Callable[[psycopg.Cursor], Dict[str, Any]]] = {
    "DUPLICATE_ORDER": _duplicate_order,
    "MISSING_CUSTOMER": _missing_customer,
    "ORPHAN_PAYMENT": _orphan_payment,
    "METRIC_ANOMALY": _metric_anomaly,
}
assert set(_STEPS) == set(SCENARIOS)


def run_scenario(code: str) -> int:
    """Run one allowlisted scenario in the demo DB and persist the outcome. Returns demo_run_id."""
    if code not in SCENARIOS:
        raise KeyError(code)
    with demo_db.demo_transaction() as cur:
        cur.execute(
            "INSERT INTO demo_lab.scenario_runs (scenario_code) VALUES (%(c)s) RETURNING demo_run_id",
            {"c": code},
        )
        demo_run_id = int(cur.fetchone()["demo_run_id"])

    try:
        with demo_db.demo_transaction() as cur:
            cur.execute("SET LOCAL lock_timeout = '5s'")
            out = _STEPS[code](cur)
            cur.execute(
                """
                UPDATE demo_lab.scenario_runs SET
                    status = 'COMPLETED', fault_details = %(fault)s::jsonb,
                    monitoring_run_id = %(run)s, observation_id = %(obs)s,
                    anomaly_result = %(anom)s, case_id = %(case)s, completed_at = NOW()
                WHERE demo_run_id = %(id)s
                """,
                {
                    "fault": Jsonb(out["fault_details"]),
                    "run": out.get("monitoring_run_id"), "obs": out.get("observation_id"),
                    "anom": out.get("anomaly_result"), "case": out.get("case_id"), "id": demo_run_id,
                },
            )
    except Exception as exc:  # the fault transaction was rolled back; record the failure
        with demo_db.demo_transaction() as cur:
            cur.execute(
                """
                UPDATE demo_lab.scenario_runs
                SET status = 'FAILED', error_message = %(err)s, completed_at = NOW()
                WHERE demo_run_id = %(id)s
                """,
                {"err": str(exc)[:500], "id": demo_run_id},
            )
        if isinstance(exc, demo_db.NotDemoDatabase):
            raise
    return demo_run_id


# --------------------------------------------------------------------------- fix and verify
# The investigation tells WHERE the fault is (e.g. RAW_DUPLICATES_EXIST supported means
# the raw source data is wrong, not the load). The fix restores the injected value in
# that raw table, then the SAME rule and diagnostic are run again as verification.

FIX_TABLE_SQL = """
    CREATE TABLE IF NOT EXISTS demo_lab.scenario_fixes (
        demo_run_id       BIGINT PRIMARY KEY REFERENCES demo_lab.scenario_runs(demo_run_id),
        fix_action        TEXT NOT NULL,
        restored_rows     INTEGER NOT NULL,
        verify_run_id     BIGINT,
        verify_status     TEXT,
        verify_violations BIGINT,
        diagnostic_after  JSONB,
        fixed_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
"""

# Fixed statements only; the restore is guarded by the injected value, so a row that
# was changed again (for example by another scenario) is left untouched.
_FIX = {
    "DUPLICATE_ORDER": {
        "restore": """UPDATE raw.orders SET order_id = %(original)s
                      WHERE ctid = %(ctid)s::tid AND order_id = %(injected)s""",
        "injected": lambda fd: fd.get("duplicate_id"),
        "rule": "order_id_unique",
        "diagnostic": "SELECT monitoring.diagnose_duplicate_orders() AS d",
        "action": "Restored the changed raw.orders row to its original order_id (the duplicate was in the raw source data).",
    },
    "MISSING_CUSTOMER": {
        "restore": """UPDATE raw.orders SET customer_id = %(original)s
                      WHERE ctid = %(ctid)s::tid AND customer_id = %(injected)s""",
        "injected": lambda fd: "DATADOC_FAULT_CUSTOMER_999",
        "rule": "customer_reference_valid",
        "diagnostic": "SELECT monitoring.diagnose_missing_customers() AS d",
        "action": "Restored the order's original, existing customer_id in raw.orders (the reference was broken in the source data, not during loading).",
    },
    "ORPHAN_PAYMENT": {
        "restore": """UPDATE raw.order_payments SET order_id = %(original)s
                      WHERE ctid = %(ctid)s::tid AND order_id = %(injected)s""",
        "injected": lambda fd: "DATADOC_FAULT_ORDER_999",
        "rule": None,
        "diagnostic": "SELECT monitoring.diagnose_payment_integrity() AS d",
        "action": "Restored the payment's original order_id in raw.order_payments (the orphan reference was in the raw source data).",
    },
}


def fix_and_verify(demo_run_id: int) -> None:
    """Undo one scenario's fault at the source, then re-run the same check. Demo DB only."""
    with demo_db.demo_transaction() as cur:
        cur.execute(FIX_TABLE_SQL)
        cur.execute(
            "SELECT scenario_code, status, fault_details FROM demo_lab.scenario_runs WHERE demo_run_id = %(id)s",
            {"id": demo_run_id},
        )
        run = cur.fetchone()
        if not run:
            raise ScenarioError("Demo run not found")
        if run["status"] != "COMPLETED":
            raise ScenarioError("Only a completed demo run can be fixed")
        spec = _FIX.get(run["scenario_code"])
        fd = run["fault_details"] or {}
        if spec is None or "fix" not in fd:
            raise ScenarioError("This run has no recorded original values to restore. Use Reset instead.")
        cur.execute("SELECT 1 FROM demo_lab.scenario_fixes WHERE demo_run_id = %(id)s", {"id": demo_run_id})
        if cur.fetchone():
            raise ScenarioError("This demo run has already been fixed")

        restored = 0
        for row in fd["fix"]["rows"]:
            cur.execute(spec["restore"], {"original": row["original"], "ctid": row["ctid"],
                                          "injected": spec["injected"](fd)})
            restored += cur.rowcount
        if restored == 0:
            raise ScenarioError("The injected value is no longer where it was put (another scenario changed "
                                "the same row). Use Reset to return to the baseline.")

        cur.execute(spec["diagnostic"])
        diagnostic = cur.fetchone()["d"]
        if spec["rule"]:
            verify_run = _rule_run(cur, spec["rule"])
        else:  # payments have no contract rule: record a run from the diagnostic, as TEST 3 does
            orphans = int(diagnostic.get("raw_orphan_payment_rows", 0))
            cur.execute(
                """
                INSERT INTO monitoring.rule_runs (rule_name, source_table, violation_count, status, completed_at)
                VALUES ('payment_integrity_test', 'raw.order_payments', %(n)s,
                        CASE WHEN %(n)s = 0 THEN 'PASS' ELSE 'FAIL' END, NOW())
                RETURNING run_id
                """,
                {"n": orphans},
            )
            verify_run = int(cur.fetchone()["run_id"])
        cur.execute("SELECT status, violation_count FROM monitoring.rule_runs WHERE run_id = %(r)s", {"r": verify_run})
        vr = cur.fetchone()
        cur.execute(
            """
            INSERT INTO demo_lab.scenario_fixes
                (demo_run_id, fix_action, restored_rows, verify_run_id, verify_status, verify_violations, diagnostic_after)
            VALUES (%(id)s, %(action)s, %(n)s, %(run)s, %(status)s, %(viol)s, %(diag)s::jsonb)
            """,
            {"id": demo_run_id, "action": spec["action"], "n": restored, "run": verify_run,
             "status": vr["status"], "viol": vr["violation_count"], "diag": Jsonb(diagnostic)},
        )


def scenario_dict(s: Scenario) -> Dict[str, Any]:
    return {
        "code": s.code, "title": s.title, "description": s.description, "fault": s.fault,
        "expected_rule_failure": s.expected_rule_failure, "affected_dataset": s.affected_dataset,
        "functions_called": s.functions_called, "expected_hypotheses": s.expected_hypotheses,
        "source_test": s.source_test, "notes": s.notes,
    }


def get(code: str) -> Optional[Scenario]:
    return SCENARIOS.get(code)
