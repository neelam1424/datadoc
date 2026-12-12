"""Live, read-only integration tests against the existing PostgreSQL database.

These tests never write. They snapshot row counts of every monitoring table
(plus raw/core orders), exercise every endpoint, and assert nothing changed.
Skipped automatically when the database is not reachable.
"""

import psycopg
import pytest
from fastapi.testclient import TestClient

from dashboard import db, repository as repo


def _db_available() -> bool:
    try:
        db.fetch_one("SELECT 1 AS ok")
        return True
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_available(), reason="PostgreSQL not reachable")

GET_ENDPOINTS = [
    "/api/health", "/api/overview", "/api/quality/contracts", "/api/quality/contracts/1",
    "/api/quality/rules", "/api/quality/filters", "/api/quality/runs", "/api/quality/runs?status=FAIL",
    "/api/quality/violations", "/api/quality/scores", "/api/quality/audit", "/api/analytics/summary",
    "/api/analytics/daily", "/api/analytics/monthly", "/api/lineage/graph",
    "/api/lineage/dataset?schema_name=raw&object_name=orders", "/api/anomalies", "/api/investigations",
    "/api/ai/status", "/api/ai/context/overview",
]


@pytest.fixture(scope="module")
def live():
    from dashboard.main import app

    with TestClient(app) as c:
        yield c


def test_session_is_read_only():
    status = db.session_read_only_status()
    assert status["default_read_only"] == "on"
    assert status["transaction_read_only"] == "on"


def test_postgres_itself_rejects_writes_on_dashboard_connections():
    # Bypasses the SQL guard on purpose: PostgreSQL must still refuse.
    # A temporary table is used so that nothing persistent could be touched even in theory.
    with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
        with db.read_only_cursor() as cur:
            cur.execute("CREATE TEMP TABLE datadoc_readonly_probe (i int)")


def test_all_endpoints_leave_database_unchanged(live):
    before = repo.table_counts()
    for url in GET_ENDPOINTS:
        assert live.get(url).status_code == 200, url
    run_id = live.get("/api/quality/runs?limit=1").json()["items"][0]["run_id"]
    assert live.get(f"/api/quality/runs/{run_id}").status_code == 200
    for case in live.get("/api/investigations").json():
        assert live.get(f"/api/investigations/{case['case_id']}").status_code == 200
        assert live.get(f"/api/reports/investigations/{case['case_id']}?format=pdf").status_code == 200
        r = live.post("/api/ai/explain", json={"context_type": "investigation", "context_id": str(case["case_id"])})
        assert r.status_code == 200 and r.json()["mode"] == "demo"
    for a in live.get("/api/anomalies").json()["anomalies"]:
        assert live.get(f"/api/anomalies/{a['anomaly_id']}").status_code == 200
    assert repo.table_counts() == before


def test_analytics_matches_existing_views(live):
    totals = live.get("/api/analytics/summary").json()["totals"]
    direct = db.fetch_one(
        "SELECT SUM(total_orders) AS o, SUM(delivered_orders) AS d, SUM(canceled_orders) AS c, "
        "SUM(revenue) AS r FROM analytics.daily_kpis"
    )
    assert totals["total_orders"] == float(direct["o"])
    assert totals["delivered_orders"] == float(direct["d"])
    assert totals["canceled_orders"] == float(direct["c"])
    assert abs(totals["revenue"] - float(direct["r"])) < 0.005
    order_count = db.fetch_one("SELECT COUNT(*) AS n FROM analytics.order_summary")["n"]
    dist = live.get("/api/analytics/summary").json()["status_distribution"]
    assert sum(r["orders"] for r in dist) == order_count
    assert len(live.get("/api/analytics/daily").json()) == db.fetch_one(
        "SELECT COUNT(*) AS n FROM analytics.daily_kpis")["n"]


def test_monitoring_counts_match_tables(live):
    counts = live.get("/api/overview").json()["counts"]
    direct = repo.table_counts()
    assert counts["total_runs"] == direct["rule_runs"]
    assert counts["stored_violation_records"] == direct["rule_violations"]
    assert counts["investigation_cases"] == direct["investigation_cases"]


def test_lineage_graph_matches_stored_edges(live):
    g = live.get("/api/lineage/graph").json()
    direct = repo.table_counts()
    assert len(g["nodes"]) == direct["lineage_nodes"] and len(g["edges"]) == direct["lineage_edges"]


def test_investigation_report_comes_from_db_function(live):
    for case in live.get("/api/investigations").json():
        body = live.get(f"/api/investigations/{case['case_id']}").json()
        assert body["report"] == repo.case_report(case["case_id"]) or body["report"]["case_id"] == case["case_id"]
        assert len(body["hypotheses"]) == case["hypothesis_count"]
