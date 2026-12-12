
-- find the top ten Brazilian states by total payment value.

WITH order_payments AS(
    SELECT
        order_id,
        SUM(payment_value) AS total_payment
    FROM core.order_payments
    GROUP BY order_id
),

state_revenue AS(
    SELECT
        c.customer_state,
        SUM(p.total_payment) AS revenue
    FROM core.orders AS o
    JOIN core.customers AS c
        ON o.customer_id = c.customer_id
    JOIN order_payments AS p
        ON o.order_id = p.order_id
    GROUP BY c.customer_state
)

SELECT *
FROM state_revenue
ORDER BY revenue DESC
LIMIT 10;