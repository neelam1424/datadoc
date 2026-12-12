"""Live Demo Lab tests. They write ONLY to `datadoc_demo` and reset it afterwards.

Verifies: the original `datadoc` is never modified, faults land only in the demo
database, monitoring rules detect them, investigation evidence is generated,
API results equal PostgreSQL rows, AI output is grounded, and reset restores
the baseline. Skipped when the demo database does not exist.
"""

import psycopg
import pytest
from fastapi.testclient import TestClient

from dashboard import db as orig_db
from dashboard import repository as orig_repo
from dashboard.db import fetch_one, using_pool
from demo_lab import db as demo_db
from demo_lab import scenarios

SNAPSHOT = (
    "SELECT string_agg(schemaname || '.' || relname || '=' || n_tup_ins || '/' || n_tup_upd || '/' || n_tup_del,"
    " ' ' ORDER BY relname, schemaname) AS s FROM pg_stat_user_tables"
)
FLUSH = "SELECT pg_stat_force_next_flush() IS NULL AS flushed"


def _demo_available() -> bool:
    try:
        with psycopg.connect(demo_db.demo_url(), connect_timeout=3) as conn:
            demo_db.assert_demo_connection(conn)
        return True
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _demo_available(), reason="datadoc_demo not available")


def _original_fingerprint():
    fetch_one(FLUSH)
    return fetch_one(SNAPSHOT)["s"], orig_repo.table_counts()


def _original_fault_rows():
    return fetch_one(
        """
        SELECT
            (SELECT COUNT(*) FROM raw.orders WHERE customer_id = 'DATADOC_FAULT_CUSTOMER_999') AS c,
            (SELECT COUNT(*) FROM raw.order_payments WHERE order_id = 'DATADOC_FAULT_ORDER_999') AS p,
            (SELECT COUNT(*) FROM (SELECT order_id FROM raw.orders GROUP BY order_id HAVING COUNT(*) > 1) d) AS d,
            (SELECT COUNT(*) FROM monitoring.metric_observations WHERE notes = 'Demo Lab: injected batch-size drop') AS o
        """
    )


@pytest.fixture(scope="module")
def lab():
    from demo_lab.main import app

    orig_db.open_pool()
    original_before = _original_fingerprint()
    demo_db.reset_demo_database()
    with TestClient(app) as client:
        baseline = client.get("/demo-api/status").json()
        previews, results, preview_writes = {}, {}, []
        for code in scenarios.SCENARIOS:
            before = client.get("/demo-api/status").json()
            previews[code] = client.get(f"/demo-api/scenarios/{code}/preview").json()
            preview_writes.append(client.get("/demo-api/status").json() != before)
            results[code] = client.post(f"/demo-api/scenarios/{code}/run").json()
        yield {"client": client, "baseline": baseline, "results": results, "original_before": original_before,
               "previews": previews, "preview_writes": preview_writes}
        client.post("/demo-api/reset")
    orig_db.close_pool()


def test_original_database_is_never_modified(lab):
    assert _original_fingerprint() == lab["original_before"]
    assert _original_fault_rows() == {"c": 0, "p": 0, "d": 0, "o": 0}


def test_faults_affect_only_the_demo_database(lab):
    status = lab["client"].get("/demo-api/status").json()
    assert status["database"] == "datadoc_demo" and status["environment"] == "DEMO"
    assert status["duplicate_order_keys"] >= 1
    assert status["fault_customer_rows"] >= 1
    assert status["fault_payment_rows"] == 1
    assert status["fault_observations"] == 1


@pytest.mark.parametrize("code", sorted(scenarios.SCENARIOS))
def test_monitoring_detects_and_investigation_records_evidence(lab, code):
    d = lab["results"][code]
    assert d["demo_run"]["status"] == "COMPLETED", d["demo_run"].get("error_message")
    if code == "METRIC_ANOMALY":
        assert d["anomaly"]["result"] == "UNUSUALLY_LOW"
        assert d["anomaly"]["anomaly"]["z_score"] < -3
    else:
        assert d["monitoring"]["run"]["status"] == "FAIL"
        assert d["monitoring"]["run"]["violation_count"] >= 1
        assert len(d["monitoring"]["impact"]) >= 1
    inv = d["investigation"]
    results = {h["hypothesis_code"]: h["result"] for h in inv["hypotheses"]}
    for hyp, expected in scenarios.SCENARIOS[code].expected_hypotheses.items():
        assert results.get(hyp) == expected
    assert len(inv["evidence"]) >= 1
    assert inv["report"]["case_id"] == inv["case"]["case_id"]
    assert len(inv["report"]["downstream_impact"]) >= 1


@pytest.mark.parametrize("code", sorted(scenarios.SCENARIOS))
def test_dashboard_results_match_postgres(lab, code):
    d = lab["results"][code]
    case_id = d["demo_run"]["case_id"]
    with psycopg.connect(demo_db.demo_url()) as conn:
        demo_db.assert_demo_connection(conn)
        with conn.cursor() as cur:
            cur.execute("SELECT hypothesis_code, result FROM monitoring.investigation_hypotheses "
                        "WHERE case_id = %s ORDER BY hypothesis_id", (case_id,))
            db_h = cur.fetchall()
            cur.execute("SELECT monitoring.get_investigation_report(%s)", (case_id,))
            db_report = cur.fetchone()[0]
            if d["demo_run"]["monitoring_run_id"]:
                cur.execute("SELECT status, violation_count FROM monitoring.rule_runs WHERE run_id = %s",
                            (d["demo_run"]["monitoring_run_id"],))
                status, count = cur.fetchone()
                assert (status, count) == (d["monitoring"]["run"]["status"], d["monitoring"]["run"]["violation_count"])
    assert [(h["hypothesis_code"], h["result"]) for h in d["investigation"]["hypotheses"]] == db_h
    assert d["investigation"]["report"]["hypotheses"] == db_report["hypotheses"]


def test_demo_results_are_persisted(lab):
    runs = lab["client"].get("/demo-api/runs").json()
    assert {r["scenario_code"] for r in runs} == set(scenarios.SCENARIOS)
    one = runs[0]
    assert lab["client"].get(f"/demo-api/runs/{one['demo_run_id']}").json()["demo_run"] == one


@pytest.mark.parametrize("code", ["DUPLICATE_ORDER", "METRIC_ANOMALY"])
def test_ai_suggestions_are_grounded_in_demo_evidence(lab, code):
    run_id = lab["results"][code]["demo_run"]["demo_run_id"]
    r = lab["client"].post(f"/demo-api/runs/{run_id}/explain", json={})
    assert r.status_code == 200
    body = r.json()
    assert body["mode"] == "demo" and body["grounding"]["unknown_refs"] == []
    cited = {ref for f in body["analysis"]["evidence_findings"] for ref in f["evidence_refs"]}
    assert f"case:{lab['results'][code]['demo_run']['case_id']}" in cited
    assert f"demo_run:{run_id}" in cited


def test_reset_restores_the_baseline(lab):
    client = lab["client"]
    assert client.post("/demo-api/reset").status_code == 200
    after = client.get("/demo-api/status").json()
    for key in ("scenario_runs", "duplicate_order_keys", "fault_customer_rows", "fault_payment_rows",
                "fault_observations", "rule_runs", "investigation_cases", "raw_orders"):
        assert after[key] == lab["baseline"][key], key
    with using_pool(demo_db.read_pool()):
        assert fetch_one("SELECT COUNT(*) AS n FROM demo_lab.scenario_runs")["n"] == 0


def test_preview_shows_the_real_record_the_scenario_then_changes(lab):
    p, r = lab["previews"], lab["results"]
    assert not any(lab["preview_writes"]), "preview must not write"
    dup = r["DUPLICATE_ORDER"]["demo_run"]["fault_details"]
    assert p["DUPLICATE_ORDER"]["record"]["order_id"] == dup["original_id"]
    assert p["DUPLICATE_ORDER"]["new_value"] == dup["duplicate_id"]
    miss = r["MISSING_CUSTOMER"]["demo_run"]["fault_details"]
    assert p["MISSING_CUSTOMER"]["record"]["order_id"] == miss["order_id"]
    assert p["MISSING_CUSTOMER"]["checks"][0] == {"label": "Customer exists in core.customers", "value": True}
    pay = p["ORPHAN_PAYMENT"]
    assert pay["record"]["order_id"] != "DATADOC_FAULT_ORDER_999"
    assert pay["checks"][0]["value"] is True
    assert p["METRIC_ANOMALY"]["record"]["mean_value"] == 100000


def test_preview_rejects_unknown_scenarios(lab):
    assert lab["client"].get("/demo-api/scenarios/DROP_TABLE/preview").status_code == 422
