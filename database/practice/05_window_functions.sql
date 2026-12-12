SELECT
    order_id,
    payment_sequential,
    payment_value,

    ROW_NUMBER() OVER (
        ORDER BY payment_value DESC
    ) AS row_number,

    RANK() OVER (
        ORDER BY payment_value DESC
    ) AS payment_rank,

    DENSE_RANK() OVER (
        ORDER BY payment_value DESC
    ) AS dense_rank

FROM core.order_payments
ORDER BY payment_value DESC
LIMIT 30;