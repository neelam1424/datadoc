import pytest

from dashboard import repository
from dashboard.sql_guard import UnsafeQueryError, assert_read_only


@pytest.mark.parametrize("name", sorted(repository.QUERIES))
def test_every_repository_query_is_read_only(name):
    assert_read_only(repository.QUERIES[name])


@pytest.mark.parametrize(
    "sql",
    [
        "INSERT INTO monitoring.rule_runs (rule_name) VALUES ('x')",
        "UPDATE raw.orders SET order_id = NULL",
        "DELETE FROM monitoring.rule_violations",
        "TRUNCATE monitoring.rule_runs",
        "DROP TABLE core.orders",
        "ALTER TABLE core.orders ADD COLUMN x int",
        "CREATE TABLE t (i int)",
        "CALL monitoring.run_basic_checks()",
        "SELECT 1; DELETE FROM core.orders",
        "WITH x AS (DELETE FROM core.orders RETURNING *) SELECT * FROM x",
        "SELECT monitoring.run_investigation(1, 'DUPLICATE_ORDERS')",
        "SELECT monitoring.check_duplicate_orders()",
        "SELECT monitoring.detect_metric_anomaly(1)",
        "SELECT monitoring.calculate_contract_score(1)",
        "SELECT set_config('default_transaction_read_only', 'off', false)",
        "SET default_transaction_read_only = off",
        "SELECT * INTO new_table FROM core.orders",
        "REFRESH MATERIALIZED VIEW analytics.monthly_revenue_mv",
        "GRANT ALL ON core.orders TO public",
        "SELECT pg_terminate_backend(1)",
    ],
)
def test_guard_rejects_writes(sql):
    with pytest.raises(UnsafeQueryError):
        assert_read_only(sql)


def test_guard_allows_verified_functions_and_ignores_literals():
    assert_read_only("SELECT * FROM monitoring.get_downstream_impact('raw', 'orders')")
    assert_read_only("SELECT * FROM monitoring.get_upstream_lineage(%(s)s, %(o)s)")
    assert_read_only("SELECT 'DELETE FROM x' AS harmless_text")
    assert_read_only("SELECT created_at, updated_at FROM monitoring.data_contracts")
