from unittest.mock import patch

from dashboard import reports
from dashboard.ai import providers
from dashboard.config import DashboardSettings

REPO = "dashboard.reports.repo"
CASE = {"case_id": 1, "investigation_type": "METRIC_ANOMALY", "source_table": "raw.orders"}
REPORT = {
    "case_id": 1, "investigation_type": "METRIC_ANOMALY", "source_table": "raw.orders", "status": "COMPLETED",
    "hypotheses": [{"hypothesis_code": "STATISTICAL_OUTLIER", "description": "d", "result": "INCONCLUSIVE",
                    "evaluated_at": "2026-11-21"}],
    "upstream_lineage": [], "downstream_impact": [{"dataset": "core.orders", "depth": 1}],
}


def _patched():
    return (
        patch(f"{REPO}.case", return_value=CASE),
        patch(f"{REPO}.case_report", return_value=REPORT),
        patch(f"{REPO}.case_hypotheses", return_value=[]),
        patch(f"{REPO}.case_evidence", return_value=[{"evidence_id": 1, "evidence_data": {"status": "NO_BASELINE"}}]),
    )


def _demo_ai():
    s = DashboardSettings(ai_provider="demo", database_url="postgresql://x")
    bundle = {"context_type": "investigation", "context_id": "1", "title": "Case 1",
              "evidence": {"case": {"ref": "case:1", "status": "COMPLETED"}}, "allowed_refs": ["case:1"]}
    return providers.explain(s, bundle, "q")


def test_report_separates_database_and_ai_sections():
    a, b, c, d = _patched()
    with a, b, c, d:
        plain = reports.build_report(1)
        with_ai = reports.build_report(1, _demo_ai())
    assert plain["ai_interpretation"] is None and plain["ai_recommendations"] is None
    assert plain["database_findings"]["report"] == REPORT
    assert with_ai["ai_interpretation"]["mode"] == "demo"
    assert "Nothing was executed" in with_ai["ai_recommendations"]["disclaimer"]


def test_pdf_and_json_render():
    a, b, c, d = _patched()
    with a, b, c, d:
        rep = reports.build_report(1, _demo_ai())
    pdf = reports.to_pdf_bytes(rep)
    assert pdf.startswith(b"%PDF") and len(pdf) > 1000
    assert b"METRIC_ANOMALY" in reports.to_json_bytes(rep)


def test_report_endpoint_404_and_ai_mismatch(client):
    with patch(f"{REPO}.case", return_value=None):
        assert client.get("/api/reports/investigations/5?format=pdf").status_code == 404
    ai = _demo_ai().model_dump()
    ai["context_id"] = "2"
    a, b, c, d = _patched()
    with a, b, c, d:
        r = client.post("/api/reports/investigations/1?format=json", json={"ai": ai})
    assert r.status_code == 422
    with a, b, c, d:
        r = client.get("/api/reports/investigations/1?format=pdf")
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf"
    assert "datadoc-case-1.pdf" in r.headers["content-disposition"]
