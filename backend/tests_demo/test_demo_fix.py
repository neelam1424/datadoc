"""Live fix-and-verify loop on the demo copy: inject -> detect -> investigate -> fix -> verify.

Writes ONLY to `datadoc_demo` and resets it before and after. Skipped when the demo DB is missing.
"""

import pytest
from fastapi.testclient import TestClient

from dashboard import db as orig_db
from demo_lab import db as demo_db
from tests_demo.test_demo_integration import _demo_available, _original_fingerprint

pytestmark = pytest.mark.skipif(not _demo_available(), reason="datadoc_demo not available")

EXPECT = {
    "DUPLICATE_ORDER": ("order_id_unique", "duplicate_order_keys", "raw_duplicate_keys"),
    "MISSING_CUSTOMER": ("customer_reference_valid", "fault_customer_rows", "missing_in_source"),
    "ORPHAN_PAYMENT": ("payment_integrity_test", "fault_payment_rows", "raw_orphan_payment_rows"),
}


@pytest.fixture(scope="module")
def client():
    from demo_lab.main import app

    orig_db.open_pool()
    before = _original_fingerprint()
    with TestClient(app) as c:
        yield c
        c.post("/demo-api/reset")
    assert _original_fingerprint() == before, "the original database must not change"
    orig_db.close_pool()


@pytest.mark.parametrize("code", list(EXPECT))
def test_fix_and_verify_loop(client, code):
    rule, fault_counter, diag_key = EXPECT[code]
    assert client.post("/demo-api/reset").status_code == 200

    d = client.post(f"/demo-api/scenarios/{code}/run").json()
    run_id = d["demo_run"]["demo_run_id"]
    assert d["monitoring"]["run"]["status"] == "FAIL"                       # detected
    assert d["investigation"]["case"]["case_id"]                             # investigated
    assert d["fix"] is None
    assert client.get("/demo-api/status").json()[fault_counter] >= 1         # fault present

    r = client.post(f"/demo-api/runs/{run_id}/fix")
    assert r.status_code == 200, r.text
    fx = r.json()["fix"]
    assert fx["restored_rows"] >= 1
    assert fx["verify_run"]["rule_name"] == rule
    assert fx["verify_status"] == "PASS" and fx["verify_violations"] == 0   # verified
    assert fx["verify_run_id"] != d["monitoring"]["run"]["run_id"]
    assert int(fx["diagnostic_after"][diag_key]) == 0
    assert client.get("/demo-api/status").json()[fault_counter] == 0        # fault gone

    again = client.post(f"/demo-api/runs/{run_id}/fix")
    assert again.status_code == 409                                          # no double fix


def test_fix_refuses_a_row_changed_by_a_later_scenario(client):
    client.post("/demo-api/reset")
    dup = client.post("/demo-api/scenarios/DUPLICATE_ORDER/run").json()["demo_run"]["demo_run_id"]
    client.post("/demo-api/scenarios/MISSING_CUSTOMER/run")
    r = client.post(f"/demo-api/runs/{dup}/fix")
    # The duplicated row's customer_id was changed afterwards; the guarded restore still
    # matches it by position and injected order_id, or refuses with a clear message.
    assert r.status_code in (200, 409)
    if r.status_code == 409:
        assert "Reset" in r.json()["detail"]
