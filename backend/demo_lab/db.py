"""Demo Lab database access. Writes are possible ONLY in `datadoc_demo`.

Guards (all must pass, checked at startup and before every write):
- the connection string's database name is exactly ``datadoc_demo``;
- PostgreSQL reports ``current_database() = 'datadoc_demo'``;
- ``demo_lab.environment`` contains ENVIRONMENT = DEMO (only the demo copy has it).
The original database name ``datadoc`` is refused everywhere.
"""

from contextlib import contextmanager
from typing import Iterator, Optional

import psycopg
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from dashboard.config import get_settings
from dashboard.db import build_read_only_pool

DEMO_DB = "datadoc_demo"
BASELINE_DB = "datadoc_demo_baseline"
ORIGINAL_DB = "datadoc"
MAINTENANCE_DB = "postgres"


class NotDemoDatabase(RuntimeError):
    """Raised when a connection is not the isolated demo database."""


def _url_for(dbname: str) -> str:
    base = get_settings().database_url
    if not base:
        raise NotDemoDatabase("DATABASE_URL is not configured")
    params = conninfo_to_dict(base)
    params["dbname"] = dbname
    return make_conninfo(**params)


def demo_url() -> str:
    url = _url_for(DEMO_DB)
    assert_demo_url(url)
    return url


def assert_demo_url(url: str) -> None:
    name = conninfo_to_dict(url).get("dbname")
    if name != DEMO_DB:
        raise NotDemoDatabase(f"Demo Lab may only connect to '{DEMO_DB}', not '{name}'")


def assert_demo_connection(conn: psycopg.Connection) -> None:
    with conn.cursor() as cur:
        cur.execute("SELECT current_database()")
        name = cur.fetchone()[0]
        if name != DEMO_DB or name == ORIGINAL_DB:
            raise NotDemoDatabase(f"Connected to '{name}', expected '{DEMO_DB}'")
        cur.execute(
            "SELECT value FROM demo_lab.environment WHERE key = 'ENVIRONMENT'"
        )
        row = cur.fetchone()
        if not row or row[0] != "DEMO":
            raise NotDemoDatabase("demo_lab.environment marker missing: not a demo database")


_write_pool: Optional[ConnectionPool] = None
_read_pool: Optional[ConnectionPool] = None


def open_pools() -> None:
    global _write_pool, _read_pool
    url = demo_url()
    if _write_pool is None:
        _write_pool = ConnectionPool(
            conninfo=url, min_size=1, max_size=3, open=False,
            # Drop connections closed by a reset done from another process.
            check=ConnectionPool.check_connection,
            kwargs={"application_name": "datadoc-demo-lab-writer",
                    "options": "-c statement_timeout=120000"},
        )
    if _read_pool is None:
        _read_pool = build_read_only_pool(url, "datadoc-demo-lab-readonly", 5)
    _write_pool.open(wait=True, timeout=15)
    _read_pool.open(wait=True, timeout=15)
    with _write_pool.connection() as conn:
        assert_demo_connection(conn)
        conn.rollback()


def close_pools() -> None:
    global _write_pool, _read_pool
    for p in (_write_pool, _read_pool):
        if p is not None:
            p.close()
    _write_pool = None
    _read_pool = None


def read_pool() -> ConnectionPool:
    if _read_pool is None:
        open_pools()
    assert _read_pool is not None
    return _read_pool


@contextmanager
def demo_transaction() -> Iterator[psycopg.Cursor]:
    """One write transaction on the demo DB; commits on success, rolls back on error."""
    if _write_pool is None:
        open_pools()
    assert _write_pool is not None
    with _write_pool.connection(timeout=15) as conn:
        assert_demo_connection(conn)
        try:
            with conn.cursor(row_factory=dict_row) as cur:
                yield cur
            conn.commit()
        except Exception:
            conn.rollback()
            raise


def reset_demo_database() -> None:
    """Recreate datadoc_demo from the frozen datadoc_demo_baseline. Never touches `datadoc`."""
    target, template = DEMO_DB, BASELINE_DB
    if target == ORIGINAL_DB or template == ORIGINAL_DB or not target.startswith("datadoc_demo"):
        raise NotDemoDatabase("Refusing to reset a non-demo database")
    close_pools()
    with psycopg.connect(_url_for(MAINTENANCE_DB), autocommit=True,
                         application_name="datadoc-demo-lab-reset") as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT datname FROM pg_database WHERE datname = %s", (template,)
            )
            if cur.fetchone() is None:
                raise NotDemoDatabase(f"Baseline '{template}' does not exist")
            # Identifiers are fixed constants above, never user input.
            cur.execute(f'DROP DATABASE IF EXISTS "{target}" WITH (FORCE)')
            cur.execute(f'CREATE DATABASE "{target}" TEMPLATE "{template}"')
    open_pools()
