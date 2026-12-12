"""DataDoc Demo Lab API: a separate, demo-only service.

Run from backend/:
    .venv/bin/uvicorn demo_lab.main:app --host 127.0.0.1 --port 8002

It can write ONLY to the isolated `datadoc_demo` database (see demo_lab/db.py),
runs ONLY the allowlisted scenarios in demo_lab/scenarios.py, and never accepts SQL.
The original `datadoc` database is never opened by this service.
"""

import logging
import threading
from contextlib import asynccontextmanager
from typing import Literal, Optional

from fastapi import FastAPI, HTTPException, Path, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from psycopg import Error as DatabaseError
from psycopg_pool import PoolTimeout
from pydantic import BaseModel, Field

from dashboard.ai.providers import AIProviderError, AIUnavailable, explain, provider_status
from dashboard.ai.schema import AIResponse
from dashboard.config import get_settings
from dashboard.context import build_context
from dashboard.db import using_pool
from demo_lab import db as demo_db
from demo_lab import reads, scenarios

logger = logging.getLogger("demo_lab")
_lock = threading.Lock()  # one scenario or reset at a time

ScenarioCode = Literal["DUPLICATE_ORDER", "MISSING_CUSTOMER", "ORPHAN_PAYMENT", "METRIC_ANOMALY"]
DEMO_LABEL = "DEMO / TEST DATA: datadoc_demo (isolated copy). The original datadoc database is never modified."


@asynccontextmanager
async def lifespan(_: FastAPI):
    demo_db.open_pools()  # refuses to start unless connected to the marked demo database
    try:
        yield
    finally:
        demo_db.close_pools()


app = FastAPI(title="DataDoc Demo Lab API (DEMO / TEST DATA)", version="1.0.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=get_settings().cors_origins,
                   allow_methods=["GET", "POST"], allow_headers=["Content-Type"])


@app.exception_handler(demo_db.NotDemoDatabase)
async def _not_demo(request: Request, exc: demo_db.NotDemoDatabase):
    logger.critical("Blocked non-demo database access: %s", exc)
    return JSONResponse(status_code=500, content={"detail": f"Safety stop: {exc}"})


@app.exception_handler(DatabaseError)
async def _db_error(request: Request, exc: DatabaseError):
    logger.error("Demo DB error on %s: %s", request.url.path, exc)
    return JSONResponse(status_code=503, content={"detail": "Demo database unavailable or query failed"})


@app.exception_handler(PoolTimeout)
async def _pool_timeout(request: Request, exc: PoolTimeout):
    return JSONResponse(status_code=503, content={"detail": "Demo database unavailable"})


@app.get("/demo-api/status")
def status():
    env = reads.environment()
    return {"label": DEMO_LABEL, "is_demo": env.get("environment") == "DEMO", **env}


@app.get("/demo-api/scenarios")
def list_scenarios():
    return [scenarios.scenario_dict(s) for s in scenarios.SCENARIOS.values()]


@app.get("/demo-api/scenarios/{code}/preview")
def preview(code: ScenarioCode):
    """Read-only: the current demo record/baseline the scenario would change (no writes)."""
    return reads.scenario_preview(code)


@app.post("/demo-api/scenarios/{code}/run")
async def run(code: ScenarioCode):
    def _go():
        if not _lock.acquire(blocking=False):
            raise HTTPException(status_code=409, detail="Another demo action is running")
        try:
            demo_run_id = scenarios.run_scenario(code)
        finally:
            _lock.release()
        return reads.scenario_run_detail(demo_run_id)

    return await run_in_threadpool(_go)


@app.get("/demo-api/runs")
def runs():
    return reads.scenario_runs()


@app.get("/demo-api/runs/{demo_run_id}")
def run_detail(demo_run_id: int = Path(ge=1)):
    d = reads.scenario_run_detail(demo_run_id)
    if not d:
        raise HTTPException(status_code=404, detail="Demo run not found")
    return d


@app.post("/demo-api/runs/{demo_run_id}/fix")
async def fix_run(demo_run_id: int = Path(ge=1)):
    """Restore the injected value at the source, then re-run the same rule and diagnostic."""
    def _go():
        if not _lock.acquire(blocking=False):
            raise HTTPException(status_code=409, detail="Another demo action is running")
        try:
            scenarios.fix_and_verify(demo_run_id)
        except scenarios.ScenarioError as exc:
            raise HTTPException(status_code=409, detail=str(exc))
        finally:
            _lock.release()
        return reads.scenario_run_detail(demo_run_id)

    return await run_in_threadpool(_go)


@app.post("/demo-api/reset")
async def reset():
    def _go():
        if not _lock.acquire(blocking=False):
            raise HTTPException(status_code=409, detail="Another demo action is running")
        try:
            demo_db.reset_demo_database()
        finally:
            _lock.release()
        return {"reset": True, **reads.environment()}

    return await run_in_threadpool(_go)


class ExplainRequest(BaseModel):
    question: Optional[str] = Field(default=None, max_length=2000)


@app.post("/demo-api/runs/{demo_run_id}/explain", response_model=AIResponse)
async def explain_run(body: ExplainRequest, demo_run_id: int = Path(ge=1)):
    settings = get_settings()
    st = provider_status(settings)
    if not st["available"]:
        raise HTTPException(status_code=503, detail=st["message"])

    def _bundle():
        detail = reads.scenario_run_detail(demo_run_id)
        if not detail:
            raise HTTPException(status_code=404, detail="Demo run not found")
        run_row = detail["demo_run"]
        if not run_row.get("case_id"):
            raise HTTPException(status_code=422, detail="This demo run produced no investigation case")
        with using_pool(demo_db.read_pool()):
            bundle = build_context("investigation", str(run_row["case_id"]))
        ref = f"demo_run:{demo_run_id}"
        scenario = scenarios.SCENARIOS[run_row["scenario_code"]]
        bundle["evidence"]["demo_fault_injection"] = {
            "ref": ref,
            "environment": "DEMO / TEST DATA (datadoc_demo)",
            "scenario": scenario.title,
            "fault_injected": scenario.fault,
            "fault_details": run_row.get("fault_details"),
            "monitoring_run_id": run_row.get("monitoring_run_id"),
        }
        refs = {ref}
        fix = detail.get("fix")
        if fix:  # the fix-and-verify result, so the AI knows whether the fault is already gone
            fix_ref = f"demo_fix:{demo_run_id}"
            bundle["evidence"]["demo_fix_and_verify"] = {
                "ref": fix_ref,
                "fix_action": fix.get("fix_action"),
                "restored_rows": fix.get("restored_rows"),
                "verify_run_id": fix.get("verify_run_id"),
                "verify_status": fix.get("verify_status"),
                "verify_violations": fix.get("verify_violations"),
            }
            refs.add(fix_ref)
        bundle["allowed_refs"] = sorted(set(bundle["allowed_refs"]) | refs)
        bundle["notes"] = list(bundle.get("notes", [])) + [
            "This case comes from the Demo Lab: the fault was deliberately injected into an isolated "
            "demo copy of the database to demonstrate detection. Explain it as a demonstration, "
            "but reason about causes and fixes as a real engineer would for this kind of fault."
        ]
        bundle["context_id"] = str(run_row["case_id"])
        return bundle

    bundle = await run_in_threadpool(_bundle)
    question = (body.question or "").strip() or (
        "Explain this injected fault simply: what went wrong, why, how the affected data is linked, "
        "and exactly how to fix it, with SQL to check the problem, fix it and confirm the fix."
    )
    try:
        return await run_in_threadpool(explain, settings, bundle, question, [])
    except AIUnavailable as e:
        raise HTTPException(status_code=503, detail=str(e))
    except AIProviderError as e:
        raise HTTPException(status_code=e.status_code, detail=str(e))
