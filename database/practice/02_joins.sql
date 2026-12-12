-- 1: Retrive order details with customer information

SELECT
    o.order_id,
    o.order_status,
    o.order_purchase_timestamp,
    c.customer_city,
    c.customer_state
FROM core.orders as o
LEFT JOIN core.customers AS c
ON o.customer_id = c.customer_id
LIMIT 20;

-- 2: Find orphan order

SELECT 
    o.order_id,
    o.customer_id
FROM raw.orders as o
LEFT JOIN raw.customers AS c
ON o.customer_id = c.customer_id
WHERE o.customer_id IS NULL;

-- 3: Join multiple tables

SELECT
    o.order_id,
    c.customer_city,
    c.customer_state,
    p.product_category_name,
    s.seller_state,
    i.price,
    i.freight_value
FROM core.orders AS o
LEFT JOIN core.customers AS c
    ON o.customer_id=c.customer_id
LEFT JOIN core.order_items AS i
    ON o.order_id = i.order_id
LEFT JOIN core.products AS p
    ON i.product_id = p.product_id
LEFT JOIN core.sellers AS s
    ON i.seller_id = s.seller_id
LIMIT 20