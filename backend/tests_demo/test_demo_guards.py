"""Safety guards of the Demo Lab (no database needed)."""

import inspect

import pytest
from fastapi.testclient import TestClient

from demo_lab import db as demo_db
from demo_lab import main, scenarios


def test_only_the_demo_database_name_is_accepted():
    demo_db.assert_demo_url("postgresql://u:p@127.0.0.1:5434/datadoc_demo")
    for bad in ("datadoc", "datadoc_demo_baseline", "postgres", "datadoc_demo2"):
        with pytest.raises(demo_db.NotDemoDatabase):
            demo_db.assert_demo_url(f"postgresql://u:p@127.0.0.1:5434/{bad}")


def test_demo_url_is_derived_with_demo_name(monkeypatch):
    from psycopg.conninfo import conninfo_to_dict

    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@127.0.0.1:5434/datadoc")
    assert conninfo_to_dict(demo_db.demo_url())["dbname"] == "datadoc_demo"


def test_reset_refuses_if_targets_were_ever_pointed_at_the_original(monkeypatch):
    monkeypatch.setattr(demo_db, "DEMO_DB", "datadoc")
    with pytest.raises(demo_db.NotDemoDatabase):
        demo_db.reset_demo_database()
    monkeypatch.setattr(demo_db, "DEMO_DB", "datadoc_demo")
    monkeypatch.setattr(demo_db, "BASELINE_DB", "datadoc")
    with pytest.raises(demo_db.NotDemoDatabase):
        demo_db.reset_demo_database()


def test_scenario_allowlist_is_exactly_four():
    assert set(scenarios.SCENARIOS) == {"DUPLICATE_ORDER", "MISSING_CUSTOMER", "ORPHAN_PAYMENT", "METRIC_ANOMALY"}
    with pytest.raises(KeyError):
        scenarios.run_scenario("DROP TABLE raw.orders")


def test_scenario_steps_never_touch_the_original_database_name():
    source = inspect.getsource(scenarios)
    assert "dbname" not in source and "connect(" not in source
    # No f-strings or string formatting are passed to execute(): all SQL is fixed text.
    execute_lines = [l for l in source.splitlines() if "cur.execute(" in l]
    assert execute_lines and not any("f\"" in l or "f'" in l or ".format(" in l for l in execute_lines)


def test_api_surface_accepts_no_sql():
    client = TestClient(main.app)  # no lifespan: no DB connection
    assert client.post("/demo-api/scenarios/ARBITRARY_SQL/run").status_code == 422
    post_routes = sorted(r.path for r in main.app.routes if "POST" in getattr(r, "methods", set()))
    assert post_routes == ["/demo-api/reset", "/demo-api/runs/{demo_run_id}/explain", "/demo-api/runs/{demo_run_id}/fix", "/demo-api/scenarios/{code}/run"]
    assert set(main.ExplainRequest.model_fields) == {"question"}


def test_every_scenario_documents_expectations():
    for s in scenarios.SCENARIOS.values():
        assert s.expected_rule_failure and s.affected_dataset and s.functions_called and s.expected_hypotheses
        if s.code != "METRIC_ANOMALY":  # retired statistical scenario, hidden in the UI
            assert s.source_test.startswith("13_root_cause_tests.sql TEST")
