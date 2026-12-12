

-- TEST 1: All six core tables contain data

SELECT 'customers' AS table_name, COUNT(*) AS row_count
FROM core.customers
UNION ALL
SELECT 'orders', COUNT(*) FROM core.orders
UNION ALL
SELECT 'products', COUNT(*) FROM core.products
UNION ALL
SELECT 'sellers', COUNT(*) FROM core.sellers
UNION ALL
SELECT 'order_items', COUNT(*) FROM core.order_items
UNION ALL
SELECT 'order_payments', COUNT(*) FROM core.order_payments;


-- TEST 2: Confirm primary and foreign key constraints

SELECT
    conrelid::regclass AS table_name,
    conname AS constraint_name,
    CASE contype
        WHEN 'p' THEN 'PRIMARY KEY'
        WHEN 'f' THEN 'FOREIGN KEY'
    END AS constraint_type
FROM pg_constraint
WHERE connamespace = 'core'::regnamespace
  AND contype IN ('p', 'f')
ORDER BY table_name, constraint_type;


-- TEST 3: Confirm analytics views exist

SELECT
    table_name,
    table_type
FROM information_schema.tables
WHERE table_schema = 'analytics'
ORDER BY table_name;


-- TEST 4: Check one-row-per-order granularity

SELECT
    (SELECT COUNT(*) FROM core.orders) AS core_orders,
    (SELECT COUNT(*) FROM analytics.order_summary) AS summary_orders,
    (SELECT COUNT(DISTINCT order_id)
     FROM analytics.order_summary) AS unique_orders;


-- TEST 5: Reconcile payment totals

SELECT
    (SELECT SUM(payment_value)
     FROM core.order_payments) AS core_payments,

    (SELECT SUM(total_payment)
     FROM analytics.order_summary) AS analytics_payments,

    (SELECT SUM(payment_value)
     FROM core.order_payments)
    -
    (SELECT SUM(total_payment)
     FROM analytics.order_summary) AS difference;


-- TEST 6: Verify daily order counts

WITH source_daily AS (
    SELECT
        order_purchase_timestamp::DATE AS order_date,
        COUNT(*) AS source_orders
    FROM core.orders
    WHERE order_purchase_timestamp IS NOT NULL
    GROUP BY 1
)
SELECT
    COALESCE(s.order_date, k.order_date) AS order_date,
    s.source_orders,
    k.total_orders
FROM source_daily s
FULL OUTER JOIN analytics.daily_kpis k
    ON s.order_date = k.order_date
WHERE s.source_orders IS DISTINCT FROM k.total_orders
ORDER BY 1;


-- TEST 7: Check materialized views

SELECT
    schemaname,
    matviewname,
    ispopulated
FROM pg_matviews
WHERE schemaname = 'analytics';
