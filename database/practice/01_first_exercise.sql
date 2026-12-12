SELECT current_database(), current_user, version();




CREATE SCHEMA IF NOT EXISTS lab;

CREATE TABLE IF NOT EXISTS lab.customers(
    customer_id INTEGER PRIMARY KEY,
    customer_name VARCHAR(100) NOT NULL
);

CREATE TABLE IF NOT EXISTS lab.orders(
    order_id INTEGER PRIMARY KEY,
    customer_id INTEGER NOT NULL,
    order_amount NUMERIC(12,2)
            CHECK (order_amount >= 0),
    order_date DATE NOT NULL,

    FOREIGN KEY(customer_id)
        REFERENCES lab.customers(customer_id)

);

SELECT * FROM lab.customers;

SELECT * FROM lab.orders;



INSERT INTO lab.customers 
VALUES 
    (1, 'Alex'),
    (2, 'Sam'),
    (3, 'Jordan');

INSERT INTO lab.orders
VALUES
    (101, 1, 500.00, '2026-11-01'),
    (102, 2, 800.00, '2026-11-01'),
    (103, 3, 700.00, '2026-11-01');


SELECT 
    SUM(order_amount) AS total_order_value
FROM lab.orders


INSERT INTO lab.customers
VALUES(1,'Michael')

INSERT INTO lab.orders
VALUES (104, 999, 400.00, '2026-11-01');

INSERT INTO lab.orders
VALUES (105, 1, -500.00, '2026-11-01');


CREATE TABLE lab.raw_orders AS
SELECT * 
FROM lab.orders;

INSERT INTO lab.raw_orders
VALUES
    (102, 2, 800.00, '2026-11-01');

SELECT SUM(order_amount) AS total_order_value
FROM lab.raw_orders;


SELECT 
    order_id,
    COUNT(*) AS occurances
FROM lab.raw_orders
GROUP BY order_id
HAVING COUNT(*) > 1