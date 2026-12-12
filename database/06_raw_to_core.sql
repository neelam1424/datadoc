
-- DataDoc: RAW TO CORE TRANSFORMATION


BEGIN;
TRUNCATE TABLE
    core.order_items,
    core.order_payments,
    core.orders,
    core.customers,
    core.products,
    core.sellers;


-- 1. CUSTOMERS
INSERT INTO core.customers (
    customer_id,
    customer_unique_id,
    customer_zip_code_prefix,
    customer_city,
    customer_state
)
SELECT
    TRIM(customer_id),
    TRIM(customer_unique_id),
    TRIM(customer_zip_code_prefix),
    TRIM(customer_city),
    UPPER(TRIM(customer_state))
FROM raw.customers
WHERE NULLIF(TRIM(customer_id), '') IS NOT NULL
  AND NULLIF(TRIM(customer_unique_id), '') IS NOT NULL
ON CONFLICT (customer_id) DO NOTHING;


-- 2. PRODUCTS
INSERT INTO core.products (
    product_id,
    product_category_name,
    product_weight_g,
    product_length_cm,
    product_height_cm,
    product_width_cm
)
SELECT
    TRIM(product_id),
    NULLIF(TRIM(product_category_name), ''),
    NULLIF(TRIM(product_weight_g), '')::NUMERIC,
    NULLIF(TRIM(product_length_cm), '')::NUMERIC,
    NULLIF(TRIM(product_height_cm), '')::NUMERIC,
    NULLIF(TRIM(product_width_cm), '')::NUMERIC
FROM raw.products
WHERE NULLIF(TRIM(product_id), '') IS NOT NULL
ON CONFLICT (product_id) DO NOTHING;


-- 3. SELLERS
INSERT INTO core.sellers (
    seller_id,
    seller_zip_code_prefix,
    seller_city,
    seller_state
)
SELECT
    TRIM(seller_id),
    TRIM(seller_zip_code_prefix),
    TRIM(seller_city),
    UPPER(TRIM(seller_state))
FROM raw.sellers
WHERE NULLIF(TRIM(seller_id), '') IS NOT NULL
ON CONFLICT (seller_id) DO NOTHING;


-- 4. ORDERS
INSERT INTO core.orders (
    order_id,
    customer_id,
    order_status,
    order_purchase_timestamp,
    order_approved_at,
    order_delivered_carrier_date,
    order_delivered_customer_date,
    order_estimated_delivery_date
)
SELECT
    TRIM(o.order_id),
    TRIM(o.customer_id),
    LOWER(TRIM(o.order_status)),
    NULLIF(TRIM(o.order_purchase_timestamp), '')::TIMESTAMP,
    NULLIF(TRIM(o.order_approved_at), '')::TIMESTAMP,
    NULLIF(TRIM(o.order_delivered_carrier_date), '')::TIMESTAMP,
    NULLIF(TRIM(o.order_delivered_customer_date), '')::TIMESTAMP,
    NULLIF(TRIM(o.order_estimated_delivery_date), '')::TIMESTAMP
FROM raw.orders AS o
JOIN core.customers AS c
    ON TRIM(o.customer_id) = c.customer_id
WHERE NULLIF(TRIM(o.order_id), '') IS NOT NULL
  AND NULLIF(TRIM(o.order_status), '') IS NOT NULL
ON CONFLICT (order_id) DO NOTHING;


-- 5. ORDER ITEMS
INSERT INTO core.order_items (
    order_id,
    order_item_id,
    product_id,
    seller_id,
    shipping_limit_date,
    price,
    freight_value
)
SELECT
    TRIM(i.order_id),
    NULLIF(TRIM(i.order_item_id), '')::INTEGER,
    TRIM(i.product_id),
    TRIM(i.seller_id),
    NULLIF(TRIM(i.shipping_limit_date), '')::TIMESTAMP,
    NULLIF(TRIM(i.price), '')::NUMERIC,
    NULLIF(TRIM(i.freight_value), '')::NUMERIC
FROM raw.order_items AS i
JOIN core.orders AS o
    ON TRIM(i.order_id) = o.order_id
JOIN core.products AS p
    ON TRIM(i.product_id) = p.product_id
JOIN core.sellers AS s
    ON TRIM(i.seller_id) = s.seller_id
WHERE NULLIF(TRIM(i.order_item_id), '') IS NOT NULL
  AND NULLIF(TRIM(i.price), '') IS NOT NULL
  AND NULLIF(TRIM(i.freight_value), '') IS NOT NULL
ON CONFLICT (order_id, order_item_id) DO NOTHING;


-- 6. ORDER PAYMENTS
INSERT INTO core.order_payments (
    order_id,
    payment_sequential,
    payment_type,
    payment_installments,
    payment_value
)
SELECT
    TRIM(p.order_id),
    NULLIF(TRIM(p.payment_sequential), '')::INTEGER,
    LOWER(TRIM(p.payment_type)),
    NULLIF(TRIM(p.payment_installments), '')::INTEGER,
    NULLIF(TRIM(p.payment_value), '')::NUMERIC
FROM raw.order_payments AS p
JOIN core.orders AS o
    ON TRIM(p.order_id) = o.order_id
WHERE NULLIF(TRIM(p.payment_sequential), '') IS NOT NULL
  AND NULLIF(TRIM(p.payment_type), '') IS NOT NULL
  AND NULLIF(TRIM(p.payment_value), '') IS NOT NULL
ON CONFLICT (order_id, payment_sequential) DO NOTHING;

COMMIT;




-- preview of rows

SELECT 'customers' AS table_name, COUNT(*) AS total_rows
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