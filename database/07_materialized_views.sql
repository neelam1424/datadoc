--can contain outdated data
CREATE MATERIALIZED VIEW IF NOT EXISTS
analytics.monthly_revenue_mv AS

SELECT
    DATE_TRUNC('month', order_date)::DATE AS month,
    SUM(total_orders) AS total_orders,
    SUM(delivered_orders) AS delivered_orders,
    SUM(revenue) AS revenue
FROM analytics.daily_kpis
GROUP BY 1;

SELECT *
FROM analytics.monthly_revenue_mv
ORDER BY month;


REFRESH MATERIALIZED VIEW
analytics.monthly_revenue_mv;