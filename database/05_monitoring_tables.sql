
CREATE TABLE IF NOT EXISTS monitoring.rejected_records (
    rejection_id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_table TEXT NOT NULL,
    source_record JSONB NOT NULL,
    rejection_reason TEXT NOT NULL,
    detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);




INSERT INTO monitoring.rejected_records (
    source_table,
    source_record,
    rejection_reason
)
SELECT
    'raw.orders',
    to_jsonb(o),
    'Missing order_id'
FROM raw.orders AS o
WHERE NULLIF(TRIM(o.order_id), '') IS NULL;


SELECT
    rejection_id,
    source_table,
    rejection_reason,
    source_record
FROM monitoring.rejected_records
ORDER BY rejection_id DESC
LIMIT 10;