CREATE TABLE IF NOT EXISTS raw.customers (
    customer_id TEXT,
    customer_unique_id TEXT,
    customer_zip_code_prefix TEXT,
    customer_city TEXT,
    customer_state TEXT
);

CREATE TABLE IF NOT EXISTS raw.orders (
    order_id TEXT,
    customer_id TEXT,
    order_status TEXT,
    order_purchase_timestamp TEXT,
    order_approved_at TEXT,
    order_delivered_carrier_date TEXT,
    order_delivered_customer_date TEXT,
    order_estimated_delivery_date TEXT
);

CREATE TABLE IF NOT EXISTS raw.order_items (
    order_id TEXT,
    order_item_id TEXT,
    product_id TEXT,
    seller_id TEXT,
    shipping_limit_date TEXT,
    price TEXT,
    freight_value TEXT
);

CREATE TABLE IF NOT EXISTS raw.order_payments (
    order_id TEXT,
    payment_sequential TEXT,
    payment_type TEXT,
    payment_installments TEXT,
    payment_value TEXT
);

CREATE TABLE IF NOT EXISTS raw.products (
    product_id TEXT,
    product_category_name TEXT,
    product_name_lenght TEXT,
    product_description_lenght TEXT,
    product_photos_qty TEXT,
    product_weight_g TEXT,
    product_length_cm TEXT,
    product_height_cm TEXT,
    product_width_cm TEXT
);

CREATE TABLE IF NOT EXISTS raw.sellers (
    seller_id TEXT,
    seller_zip_code_prefix TEXT,
    seller_city TEXT,
    seller_state TEXT
);


SELECT table_schema, table_name
FROM information_schema.tables
WHERE table_schema = 'raw'
ORDER BY table_name;


--verification

SELECT
    (SELECT COUNT(*) FROM raw.customers) +
    (SELECT COUNT(*) FROM raw.orders) +
    (SELECT COUNT(*) FROM raw.order_items) +
    (SELECT COUNT(*) FROM raw.order_payments) +
    (SELECT COUNT(*) FROM raw.products) +
    (SELECT COUNT(*) FROM raw.sellers)
AS total_rows;




-- Investigation


-- 1: Detecting duplicate orders

    SELECT
        order_id,
        COUNT(*) AS occurance
    FROM raw.orders
    GROUP BY order_id
    HAVING COUNT(*) > 1

-- 2: Identifying missing delivery dates
SELECT 
    COUNT(*) AS missing_delivery_dates
FROM raw.orders
WHERE order_delivered_customer_date IS NULL;


-- 3: Understand order status distribution

SELECT
    order_status,
    COUNT(*) AS total_orders
FROM raw.orders
GROUP BY order_status
ORDER BY total_orders DESC;


-- 4: Identify orphan orders

SELECT 
    o.order_id,
    o.customer_id
FROM raw.orders AS o
LEFT JOIN raw.customers AS c
    ON o.customer_id = c.customer_id
WHERE c.customer_id IS NULL;


-- 5: Investigate missing dates instead of blindly flagging them


SELECT
    order_status,
    COUNT(*) AS total_order,
    COUNT(*) FILTER(
        WHERE order_delivered_customer_date IS NULL
    ) AS missing_delivry_dates
FROM raw.orders
GROUP BY order_status
ORDER BY total_order DESC;
