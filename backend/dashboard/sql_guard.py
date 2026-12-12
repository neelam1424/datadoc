"""Static guard that every dashboard SQL statement is a single read-only query.

This is defence in depth. The connection is also forced read-only by
PostgreSQL (``default_transaction_read_only=on`` plus a READ ONLY transaction).
"""

import re

# Functions verified as STABLE and SELECT-only (see docs/DASHBOARD_IMPLEMENTATION_PLAN.md).
ALLOWED_DB_FUNCTIONS = frozenset(
    {
        "monitoring.get_downstream_impact",
        "monitoring.get_upstream_lineage",
        "monitoring.get_rule_run_impact",
        "monitoring.get_investigation_report",
    }
)

_FORBIDDEN = re.compile(
    r"\b(INSERT|UPDATE|DELETE|MERGE|UPSERT|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|"
    r"COPY|CALL|DO|EXECUTE|VACUUM|ANALYZE|REFRESH|REINDEX|CLUSTER|LOCK|SET|RESET|"
    r"COMMENT|SECURITY|LISTEN|NOTIFY|PREPARE|DEALLOCATE|IMPORT|INTO)\b",
    re.IGNORECASE,
)
_SCHEMA_CALL = re.compile(
    r"\b(raw|core|analytics|monitoring|pg_catalog|public)\.([a-z_][a-z0-9_]*)\s*\(",
    re.IGNORECASE,
)
_WRITE_FUNCS = re.compile(
    r"\b(pg_terminate_backend|pg_cancel_backend|pg_reload_conf|lo_import|lo_export|"
    r"dblink|pg_read_file|pg_write_file|set_config|nextval|setval)\s*\(",
    re.IGNORECASE,
)


class UnsafeQueryError(ValueError):
    pass


def _strip(sql: str) -> str:
    sql = re.sub(r"--[^\n]*", " ", sql)
    sql = re.sub(r"/\*.*?\*/", " ", sql, flags=re.S)
    # Remove string literals so keywords inside them don't trigger matches.
    sql = re.sub(r"'(?:[^']|'')*'", "''", sql)
    return sql.strip()


def assert_read_only(sql: str) -> None:
    body = _strip(sql)
    if body.endswith(";"):
        body = body[:-1].rstrip()
    if ";" in body:
        raise UnsafeQueryError("Multiple statements are not allowed")
    if not re.match(r"^(SELECT|WITH)\b", body, re.IGNORECASE):
        raise UnsafeQueryError("Only SELECT/WITH queries are allowed")
    match = _FORBIDDEN.search(body)
    if match:
        raise UnsafeQueryError(f"Forbidden keyword: {match.group(1).upper()}")
    if _WRITE_FUNCS.search(body):
        raise UnsafeQueryError("Forbidden function call")
    for schema, name in _SCHEMA_CALL.findall(body):
        qualified = f"{schema.lower()}.{name.lower()}"
        if qualified not in ALLOWED_DB_FUNCTIONS:
            raise UnsafeQueryError(f"Function not in allowlist: {qualified}")
