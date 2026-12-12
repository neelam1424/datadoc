"""DataDoc read-only dashboard API.

Run from backend/:
    .venv/bin/uvicorn dashboard.main:app --host 127.0.0.1 --port 8001 --reload

It exposes only read endpoints plus AI explanation and report
generation, none of which modify PostgreSQL.
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from psycopg import Error as DatabaseError
from psycopg_pool import PoolTimeout

from dashboard import db
from dashboard.config import get_settings
from dashboard.routers import ai, data, reports
from dashboard.sql_guard import UnsafeQueryError

logger = logging.getLogger("dashboard")
VERSION = "1.0.0"


@asynccontextmanager
async def lifespan(_: FastAPI):
    db.open_pool()
    try:
        yield
    finally:
        db.close_pool()


app = FastAPI(
    title="DataDoc Dashboard API (read-only)",
    description="Read-only access to DataDoc monitoring, lineage, anomaly and investigation results, "
    "plus AI explanations and report downloads. No endpoint modifies the database.",
    version=VERSION,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_origins,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@app.exception_handler(DatabaseError)
async def _db_error(request: Request, exc: DatabaseError):
    logger.error("Database error on %s %s: %s", request.method, request.url.path, type(exc).__name__)
    return JSONResponse(status_code=503, content={"detail": "Database unavailable or query failed"})


@app.exception_handler(PoolTimeout)
async def _pool_timeout(request: Request, exc: PoolTimeout):
    return JSONResponse(status_code=503, content={"detail": "Database unavailable"})


@app.exception_handler(UnsafeQueryError)
async def _unsafe(request: Request, exc: UnsafeQueryError):
    logger.critical("Blocked unsafe query on %s: %s", request.url.path, exc)
    return JSONResponse(status_code=500, content={"detail": "Query blocked by read-only guard"})


app.include_router(data.router)
app.include_router(ai.router)
app.include_router(reports.router)


@app.get("/api/health", tags=["System"])
def health():
    settings = get_settings()
    try:
        status = db.session_read_only_status()
    except (DatabaseError, PoolTimeout):
        raise HTTPException(status_code=503, detail="Database unavailable")
    return {
        "status": "healthy",
        "version": VERSION,
        "database": "connected",
        "read_only_session": status.get("transaction_read_only") == "on",
        "db_user": status.get("db_user"),
        "dedicated_readonly_role": settings.uses_dedicated_readonly_role,
    }
