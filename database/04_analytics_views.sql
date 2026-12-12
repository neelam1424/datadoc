-- order level analytical view

CREATE OR REPLACE VIEW analytics.order_summary AS 


WITH item_totals AS (
    SELECT
        order_id,
        COUNT(*) AS total_items,
        SUM(price) AS item_value,
        SUM(freight_value) AS freight_value
    FROM core.order_items
    GROUP BY order_id
),

payment_totals AS (
    SELECT
        order_id,
        SUM(payment_value) AS total_payment
    FROM core.order_payments
    GROUP BY order_id
)


SELECT
    o.order_id,
    o.customer_id,
    o.order_status,
    o.order_purchase_timestamp,
    c.customer_city,
    c.customer_state,
    COALESCE(i.total_items, 0) AS total_items,
    i.item_value,
    i.freight_value,
    p.total_payment

FROM core.orders AS o

JOIN core.customers AS c
    ON o.customer_id = c.customer_id

LEFT JOIN item_totals AS i
    ON o.order_id = i.order_id

LEFT JOIN payment_totals AS p
    ON o.order_id = p.order_id;



SELECT *
FROM analytics.order_summary
LIMIT 20;


SELECT
    COUNT(*) AS total_rows,
    COUNT(DISTINCT order_id) AS unique_orders
FROM analytics.order_summary;

-- daily business KPIs(Key Performance Indicators)
CREATE OR REPLACE VIEW analytics.daily_kpis AS

SELECT
    order_purchase_timestamp::DATE AS order_date,

    COUNT(*) AS total_orders,

    COUNT(*) FILTER (
        WHERE order_status = 'delivered'
    ) AS delivered_orders,

    COUNT(*) FILTER (
        WHERE order_status = 'canceled'
    ) AS canceled_orders,

    COUNT(DISTINCT customer_id) AS customer_records,

    COALESCE(
    SUM(total_payment) FILTER (
        WHERE order_status = 'delivered'
    ),
    0
) AS revenue,

    ROUND(
        AVG(total_payment) FILTER (
            WHERE order_status = 'delivered'
        ),
        2
    ) AS average_order_value

FROM analytics.order_summary

WHERE order_purchase_timestamp IS NOT NULL

GROUP BY order_purchase_timestamp::DATE;

SELECT *
FROM analytics.daily_kpis
ORDER BY order_date DESC
LIMIT 30;