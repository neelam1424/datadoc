-- 1: Find above-avergae priced products

SELECT
    order_id,
    product_id,
    price
FROM core.order_items
WHERE price >
(SELECT
    AVG(price)
FROM core.order_items)
ORDER BY price DESC
LIMIT 20;


SELECT 
*
FROM core.order_items
LIMIT 20;




-- 2: Find orders without payments

SELECT 
    o.order_id,
    o.order_status
FROM core.orders AS o
WHERE NOT EXISTS(
    SELECT 1
    FROM core.order_payments AS p
    WHERE p.order_id = o.order_id
)