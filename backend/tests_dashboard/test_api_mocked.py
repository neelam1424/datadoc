"""Routing, validation and error handling with the repository mocked (no database)."""

from unittest.mock import patch

from psycopg import OperationalError

R = "dashboard.routers.data.repo"


def test_only_get_routes_except_ai_and_reports():
    from dashboard.main import app

    for route in app.routes:
        methods = getattr(route, "methods", set()) or set()
        if methods & {"POST", "PUT", "PATCH", "DELETE"}:
            assert route.path in ("/api/ai/explain", "/api/reports/investigations/{case_id}"), route.path
            assert not methods & {"PUT", "PATCH", "DELETE"}


def test_overview_shape(client):
    with patch(f"{R}.overview_counts", return_value={"total_runs": 2}), \
         patch(f"{R}.latest_rule_status", return_value=[]), \
         patch(f"{R}.latest_scores", return_value=[]), \
         patch(f"{R}.run_timeline", return_value=[]), \
         patch(f"{R}.runs", return_value=[]), \
         patch(f"{R}.anomalies", return_value=[]), \
         patch(f"{R}.cases", return_value=[]):
        r = client.get("/api/overview")
    assert r.status_code == 200
    body = r.json()
    assert body["counts"]["total_runs"] == 2
    assert body["recent_runs"] == [] and body["recent_investigations"] == []


def test_runs_pagination_and_filters_forwarded(client):
    rows = [{"run_id": 34, "status": "FAIL", "total_count": 7}]
    with patch(f"{R}.runs", return_value=rows) as m:
        r = client.get("/api/quality/runs?status=FAIL&severity=CRITICAL&search=unique&limit=5&offset=5")
    assert r.status_code == 200
    assert r.json() == {"items": [{"run_id": 34, "status": "FAIL"}], "total": 7, "limit": 5, "offset": 5}
    kwargs = m.call_args.kwargs
    assert kwargs["status"] == "FAIL" and kwargs["severity"] == "CRITICAL" and kwargs["search"] == "unique"


def test_runs_empty_result(client):
    with patch(f"{R}.runs", return_value=[]):
        r = client.get("/api/quality/runs")
    assert r.json()["total"] == 0 and r.json()["items"] == []


def test_invalid_requests_rejected(client):
    assert client.get("/api/quality/runs?status=DROP").status_code == 422
    assert client.get("/api/quality/runs?limit=100000").status_code == 422
    assert client.get("/api/quality/runs?offset=-1").status_code == 422
    assert client.get("/api/quality/runs/0").status_code == 422
    assert client.get("/api/quality/runs?date_from=2020-02-01&date_to=2020-01-01").status_code == 422
    assert client.get("/api/lineage/dataset?schema_name=raw;drop&object_name=orders").status_code == 422
    assert client.get("/api/analytics/daily?date_from=not-a-date").status_code == 422


def test_missing_run_and_case_404(client):
    with patch(f"{R}.run", return_value=None):
        assert client.get("/api/quality/runs/9999").status_code == 404
    with patch(f"{R}.case", return_value=None):
        assert client.get("/api/investigations/9999").status_code == 404
    with patch(f"{R}.anomaly", return_value=None):
        assert client.get("/api/anomalies/9999").status_code == 404


def test_run_detail_flags_missing_violation_records(client):
    run = {"run_id": 34, "rule_id": 2, "violation_count": 1, "stored_violation_records": 0}
    with patch(f"{R}.run", return_value=run), patch(f"{R}.rule_detail", return_value={"rule_id": 2}), \
         patch(f"{R}.violations", return_value=[]), patch(f"{R}.run_audit", return_value=[]), \
         patch(f"{R}.run_impact", return_value=[]):
        body = client.get("/api/quality/runs/34").json()
    assert body["violation_records_missing"] is True


def test_database_error_returns_503(client):
    with patch(f"{R}.contracts", side_effect=OperationalError("down")):
        r = client.get("/api/quality/contracts")
    assert r.status_code == 503
    assert "down" not in r.text  # internal details are not exposed


def test_ai_status_unavailable_without_key(client, monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "")
    r = client.get("/api/ai/status")
    assert r.json()["available"] is False and r.json()["mode"] == "unavailable"
    r = client.post("/api/ai/explain", json={"context_type": "overview"})
    assert r.status_code == 503


def test_ai_explain_validation(client):
    assert client.post("/api/ai/explain", json={"context_type": "sql"}).status_code == 422
    assert client.post("/api/ai/explain", json={"context_type": "run", "context_id": "1; DROP"}).status_code == 422
