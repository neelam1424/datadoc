SELECT
    table_name,
    table_type
FROM information_schema.tables
WHERE table_schema = 'analytics'
ORDER BY table_name;


SELECT
    (SELECT COUNT(*) FROM core.orders) AS core_orders,
    (SELECT COUNT(*) FROM analytics.order_summary) AS summary_rows,
    (SELECT COUNT(DISTINCT order_id)
     FROM analytics.order_summary) AS unique_orders;



WITH core_payments AS (
    SELECT SUM(payment_value) AS total
    FROM core.order_payments
),
summary_payments AS (
    SELECT SUM(total_payment) AS total
    FROM analytics.order_summary
)
SELECT
    c.total AS core_payment_total,
    s.total AS analytics_payment_total,
    c.total - s.total AS difference
FROM core_payments c
CROSS JOIN summary_payments s;


WITH expected_daily AS (
    SELECT
        order_purchase_timestamp::DATE AS order_date,
        COUNT(*) AS expected_orders
    FROM core.orders
    WHERE order_purchase_timestamp IS NOT NULL
    GROUP BY 1
)
SELECT
    COALESCE(e.order_date, k.order_date) AS order_date,
    e.expected_orders,
    k.total_orders,
    e.expected_orders - k.total_orders AS difference
FROM expected_daily e
FULL OUTER JOIN analytics.daily_kpis k
    ON e.order_date = k.order_date
WHERE e.expected_orders IS DISTINCT FROM k.total_orders
ORDER BY order_date;