
DO $$
BEGIN
    IF current_database() NOT IN ('datadoc_demo', 'datadoc_demo_baseline') THEN
        RAISE EXCEPTION 'demo_lab schema may only be created in a demo database, not %', current_database();
    END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS demo_lab;

-- Environment marker: the demo backend refuses to start without ENVIRONMENT = DEMO.
CREATE TABLE IF NOT EXISTS demo_lab.environment (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
INSERT INTO demo_lab.environment (key, value) VALUES
    ('ENVIRONMENT', 'DEMO'),
    ('SOURCE_DATABASE', 'datadoc'),
    ('BASELINE_CREATED_AT', NOW()::TEXT)
ON CONFLICT (key) DO NOTHING;

-- One row per Demo Lab scenario execution (persisted results).
CREATE TABLE IF NOT EXISTS demo_lab.scenario_runs (
    demo_run_id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    scenario_code      TEXT NOT NULL
        CHECK (scenario_code IN ('DUPLICATE_ORDER', 'MISSING_CUSTOMER', 'ORPHAN_PAYMENT', 'METRIC_ANOMALY')),
    status             TEXT NOT NULL DEFAULT 'RUNNING'
        CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED')),
    fault_details      JSONB,
    monitoring_run_id  BIGINT,
    observation_id     BIGINT,
    anomaly_result     TEXT,
    case_id            BIGINT,
    error_message      TEXT,
    started_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at       TIMESTAMPTZ
);


CREATE TABLE IF NOT EXISTS demo_lab.scenario_fixes (
    demo_run_id       BIGINT PRIMARY KEY REFERENCES demo_lab.scenario_runs(demo_run_id),
    fix_action        TEXT NOT NULL,
    restored_rows     INTEGER NOT NULL,
    verify_run_id     BIGINT,
    verify_status     TEXT,
    verify_violations BIGINT,
    diagnostic_after  JSONB,
    fixed_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
