"""Read-only PostgreSQL access for the dashboard.

Three independent layers keep this read-only:
1. Every statement passes ``sql_guard.assert_read_only`` before execution.
2. Every session starts with ``default_transaction_read_only=on``.
3. Every pooled connection runs READ ONLY transactions (``conn.read_only``),
   and each transaction is rolled back, never committed.
"""

from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Dict, Iterator, List, Optional

import psycopg
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from dashboard.config import get_settings
from dashboard.sql_guard import assert_read_only

_pool: Optional[ConnectionPool] = None
# Lets another read-only pool (the Demo Lab's) reuse the same repository code.
_pool_override: ContextVar[Optional[ConnectionPool]] = ContextVar("pool_override", default=None)


def _configure(conn: psycopg.Connection) -> None:
    conn.read_only = True


def build_read_only_pool(conninfo: str, application_name: str, max_size: int = 5) -> ConnectionPool:
    settings = get_settings()
    options = (
        "-c default_transaction_read_only=on "
        f"-c statement_timeout={int(settings.db_statement_timeout_ms)}"
    )
    return ConnectionPool(
        conninfo=conninfo,
        min_size=1,
        max_size=max_size,
        open=False,
        configure=_configure,
        # Drop connections the server has closed (e.g. the demo database was reset).
        check=ConnectionPool.check_connection,
        kwargs={"options": options, "application_name": application_name},
    )


def _build_pool() -> ConnectionPool:
    settings = get_settings()
    return build_read_only_pool(
        settings.effective_database_url, "datadoc-dashboard-readonly", settings.db_pool_max_size
    )


@contextmanager
def using_pool(pool: ConnectionPool) -> Iterator[None]:
    """Run repository reads against another read-only pool (used by the Demo Lab)."""
    token = _pool_override.set(pool)
    try:
        yield
    finally:
        _pool_override.reset(token)


def open_pool() -> None:
    global _pool
    if _pool is None:
        _pool = _build_pool()
    _pool.open(wait=False)


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


@contextmanager
def read_only_cursor() -> Iterator[psycopg.Cursor]:
    pool = _pool_override.get()
    if pool is None:
        if _pool is None:
            open_pool()
        pool = _pool
    assert pool is not None
    with pool.connection(timeout=10) as conn:
        try:
            with conn.cursor(row_factory=dict_row) as cur:
                yield cur
        finally:
            # Never commit: discard the read-only transaction.
            conn.rollback()


def fetch_all(sql: str, params: Optional[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
    assert_read_only(sql)
    with read_only_cursor() as cur:
        cur.execute(sql, params or {})
        return list(cur.fetchall())


def fetch_one(sql: str, params: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
    assert_read_only(sql)
    with read_only_cursor() as cur:
        cur.execute(sql, params or {})
        return cur.fetchone()


def session_read_only_status() -> Dict[str, Any]:
    return fetch_one(
        """
        SELECT
            current_setting('default_transaction_read_only') AS default_read_only,
            current_setting('transaction_read_only') AS transaction_read_only,
            current_user AS db_user,
            current_database() AS db_name
        """
    ) or {}
