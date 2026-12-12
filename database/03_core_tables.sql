
-- database/03_core_tables.sql

CREATE TABLE IF NOT EXISTS core.customers (
    customer_id TEXT PRIMARY KEY,
    customer_unique_id TEXT NOT NULL,
    customer_zip_code_prefix VARCHAR(5),
    customer_city TEXT,
    customer_state VARCHAR(2)
);

CREATE TABLE IF NOT EXISTS core.products (
    product_id TEXT PRIMARY KEY,
    product_category_name TEXT,
    product_weight_g NUMERIC(12, 2),
    product_length_cm NUMERIC(12, 2),
    product_height_cm NUMERIC(12, 2),
    product_width_cm NUMERIC(12, 2)
);

CREATE TABLE IF NOT EXISTS core.sellers (
    seller_id TEXT PRIMARY KEY,
    seller_zip_code_prefix VARCHAR(5),
    seller_city TEXT,
    seller_state VARCHAR(2)
);

CREATE TABLE IF NOT EXISTS core.orders (
    order_id TEXT PRIMARY KEY,
    customer_id TEXT NOT NULL
        REFERENCES core.customers(customer_id),
    order_status TEXT NOT NULL,
    order_purchase_timestamp TIMESTAMP,
    order_approved_at TIMESTAMP,
    order_delivered_carrier_date TIMESTAMP,
    order_delivered_customer_date TIMESTAMP,
    order_estimated_delivery_date TIMESTAMP
);

CREATE TABLE IF NOT EXISTS core.order_items (
    order_id TEXT NOT NULL
        REFERENCES core.orders(order_id),
    order_item_id INTEGER NOT NULL,
    product_id TEXT NOT NULL
        REFERENCES core.products(product_id),
    seller_id TEXT NOT NULL
        REFERENCES core.sellers(seller_id),
    shipping_limit_date TIMESTAMP,
    price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
    freight_value NUMERIC(12, 2) NOT NULL
        CHECK (freight_value >= 0),
    PRIMARY KEY (order_id, order_item_id)
);

CREATE TABLE IF NOT EXISTS core.order_payments (
    order_id TEXT NOT NULL
        REFERENCES core.orders(order_id),
    payment_sequential INTEGER NOT NULL,
    payment_type TEXT NOT NULL,
    payment_installments INTEGER,
    payment_value NUMERIC(12, 2) NOT NULL
        CHECK (payment_value >= 0),
    PRIMARY KEY (order_id, payment_sequential)
);
