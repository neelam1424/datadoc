--procedure to count core orders
CREATE OR REPLACE FUNCTION monitoring.count_core_orders()
RETURNS BIGINT
LANGUAGE plpgsql
AS $$
DECLARE 
    v_total_orders BIGINT;
BEGIN
    SELECT COUNT(*)
    INTO v_total_orders
    FROM core.orders;

    RETURN v_total_orders;
END
$$

SELECT monitoring.count_core_orders()


SELECT
    COUNT(*)
FROM core.orders;


-- Checking if order exists

CREATE OR REPLACE FUNCTION monitoring.check_orders_exists()
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
    v_total_orders BIGINT;
BEGIN 
    SELECT COUNT(*)
    INTO v_total_orders
    FROM core.orders;

    IF v_total_orders = 0 THEN
        RETURN 'FAIL: No orders found';
    ELSE
        RETURN 'PASS: Orders exists';
    END IF;

END;
$$;

SELECT monitoring.check_orders_exists();