import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DemoLabPage } from "../pages/DemoLab";
import { mockApi, renderWithProviders } from "./utils";

const status = { label: "DEMO", is_demo: true, database: "datadoc_demo", environment: "DEMO", source_database: "datadoc",
  baseline_created_at: "2026-11-28T18:05:09Z", scenario_runs: 0, duplicate_order_keys: 0, fault_customer_rows: 0,
  fault_payment_rows: 0, fault_observations: 0, rule_runs: 31, investigation_cases: 1, raw_orders: 99441 };
const scenarios = [{ code: "DUPLICATE_ORDER", title: "Duplicate order", description: "Two orders share an id.",
  fault: "UPDATE raw.orders …", expected_rule_failure: "order_id_unique", affected_dataset: "raw.orders",
  functions_called: ["monitoring.evaluate_contract_rule(order_id_unique)"],
  expected_hypotheses: { RAW_DUPLICATES_EXIST: "SUPPORTED" }, source_test: "12_root_cause_engine.sql TEST 1", notes: [] }];
const detail = {
  demo_run: { demo_run_id: 1, scenario_code: "DUPLICATE_ORDER", status: "COMPLETED", fault_details: { table: "raw.orders", changed_rows: 1, duplicate_id: "aaa", original_id: "zzz" } as Record<string, unknown>,
    monitoring_run_id: 42, observation_id: null, anomaly_result: null, case_id: 7, error_message: null,
    started_at: "2026-11-28T18:10:00Z", completed_at: "2026-11-28T18:10:02Z" },
  monitoring: { run: { run_id: 42, rule_name: "order_id_unique", source_table: "raw.orders", status: "FAIL", violation_count: 2 },
    rule: { rule_id: 2, rule_name: "order_id_unique", rule_type: "UNIQUE", column_name: "order_id", rule_parameters: {} }, violations: [], audit: [], impact: [] },
  anomaly: null,
  investigation: {
    case: { case_id: 7, investigation_type: "DUPLICATE_ORDERS", status: "COMPLETED", root_cause_category: "RAW_DUPLICATE_DETECTED", summary: "s" },
    report: { source_table: "raw.orders", downstream_impact: [{ dataset: "core.orders", depth: 1 }] },
    hypotheses: [{ hypothesis_id: 13, case_id: 7, hypothesis_code: "RAW_DUPLICATES_EXIST", hypothesis_description: "d", result: "SUPPORTED", evaluated_at: "x" }],
    evidence: [{ evidence_id: 13, case_id: 7, hypothesis_id: 13, evidence_type: "SQL_DIAGNOSTIC", source_table: "raw.orders", record_key: null, evidence_data: { raw_duplicate_keys: 1 }, collected_at: "x" }],
  },
};

const preview = { table: "raw.orders", field: "order_id", new_value: "aaa",
  record: { order_id: "zzz", customer_id: "c1", order_status: "delivered", order_purchase_timestamp: "2017-01-01" },
  checks: [{ label: "Rows with order_id aaa", value: 1 }] };

describe("Demo Lab", () => {
  it("labels the environment as DEMO / TEST DATA and runs a scenario by code only", async () => {
    const { calls } = mockApi({
      "/demo-api/status": { body: status }, "/demo-api/scenarios": { body: scenarios }, "/demo-api/runs": { body: [] },
      "/demo-api/scenarios/DUPLICATE_ORDER/run": { body: detail },
      "/demo-api/scenarios/DUPLICATE_ORDER/preview": { body: preview },
      "/api/ai/status": { body: { available: false, mode: "unavailable", message: "no key" } },
    });
    renderWithProviders(<DemoLabPage />);
    expect(screen.getByText("DEMO / TEST DATA")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("radio", { name: /Duplicate Order/ }));
    // Inject is enabled only after the service verifies the isolated demo database.
    await waitFor(() => expect(screen.getByRole("button", { name: /Inject error/ })).toBeEnabled());
    expect(await screen.findByText(/This will change/)).toHaveTextContent("from zzz to aaa");
    await userEvent.click(screen.getByRole("button", { name: /Inject error/ }));
    expect(await screen.findByText("DataDoc caught the error.")).toBeInTheDocument();
    // The five simple steps, in order.
    for (const t of ["Choose an error to inject", "Error found", "Original data vs injected data", "Evidence: why it happened", "Advice and fix (with AI)"]) {
      expect(screen.getByRole("region", { name: t })).toBeInTheDocument();
    }
    // Comparison shows the real original and injected values.
    const compare = screen.getByRole("region", { name: "Original data vs injected data" });
    expect(compare).toHaveTextContent("zzz");
    expect(compare).toHaveTextContent("aaa");
    expect(screen.getByText("Confirmed")).toBeInTheDocument();
    expect(screen.getByLabelText("AI advice")).toBeInTheDocument();
    // Technical links stay available inside the collapsed details.
    expect(screen.getByRole("link", { name: /View Investigation #7/ })).toHaveAttribute("href", "/investigations?demo_run=1");
    expect(screen.getByRole("link", { name: /View Monitoring Result/ })).toHaveAttribute("href", "/?demo_run=1");
    const post = calls.find((c) => c.url === "/demo-api/scenarios/DUPLICATE_ORDER/run");
    expect(post?.init?.method).toBe("POST");
    expect(post?.init?.body).toBeUndefined();
  });

  it("shows an error state when the demo service is not running", async () => {
    mockApi({ "/demo-api/status": { status: 503, body: { detail: "Demo database unavailable" } }, 
      "/demo-api/scenarios": { status: 503, body: { detail: "Demo database unavailable" } }, "/demo-api/runs": { body: [] } });
    renderWithProviders(<DemoLabPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Demo database unavailable");
    expect(screen.queryByRole("button", { name: /Inject error/ })).not.toBeInTheDocument();
  });
});

describe("Demo Lab isolation guard", () => {
  it("disables Inject error when the service does not confirm the isolated database", async () => {
    mockApi({ "/demo-api/status": { body: { ...status, database: "datadoc", is_demo: false } }, "/demo-api/scenarios": { body: scenarios } });
    renderWithProviders(<DemoLabPage />);
    expect(await screen.findByRole("button", { name: /Inject error/ })).toBeDisabled();
  });
});

describe("Demo Lab scope", () => {
  it("hides the statistical metric scenario even if the backend offers it", async () => {
    const metric = { ...scenarios[0], code: "METRIC_ANOMALY", title: "Metric anomaly", description: "metric" };
    mockApi({ "/demo-api/status": { body: status }, "/demo-api/scenarios": { body: [...scenarios, metric] }, "/demo-api/runs": { body: [] },
      "/demo-api/scenarios/DUPLICATE_ORDER/preview": { body: { table: "raw.orders", field: "order_id", new_value: "a", record: { order_id: "z" }, checks: [] } } });
    renderWithProviders(<DemoLabPage />);
    expect(await screen.findByRole("radio", { name: /Duplicate Order/ })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /Metric/ })).not.toBeInTheDocument();
  });
});

describe("Demo Lab fix and verify", () => {
  it("applies the fix by run id and shows the PASS re-check and where the fault is", async () => {
    const injected = { ...detail, fix: null, demo_run: { ...detail.demo_run,
      fault_details: { ...detail.demo_run.fault_details, fix: { rows: [{ ctid: "(0,1)", original: "zzz" }] } } } };
    const fixed = { ...injected, fix: { demo_run_id: 1, fix_action: "Restored the changed raw.orders row.", restored_rows: 1,
      verify_run_id: 43, verify_status: "PASS", verify_violations: 0, diagnostic_after: { raw_duplicate_keys: 0 }, fixed_at: "x",
      verify_run: { run_id: 43, rule_name: "order_id_unique", source_table: "raw.orders", status: "PASS", violation_count: 0 }, verify_violations_rows: [] } };
    const graph = { nodes: [
      { node_id: 1, schema_name: "raw", object_name: "orders", dataset: "raw.orders", object_type: "TABLE", layer: "raw", description: null },
      { node_id: 2, schema_name: "core", object_name: "orders", dataset: "core.orders", object_type: "TABLE", layer: "core", description: null }],
      edges: [{ edge_id: 1, upstream_node_id: 1, downstream_node_id: 2, relationship_type: "LOADS" }] };
    const { calls } = mockApi({
      "/demo-api/status": { body: status }, "/demo-api/scenarios": { body: scenarios }, "/demo-api/runs": { body: [] },
      "/demo-api/scenarios/DUPLICATE_ORDER/run": { body: injected },
      "/demo-api/scenarios/DUPLICATE_ORDER/preview": { body: preview },
      "/demo-api/runs/1/fix": { body: fixed },
      "/lineage/graph": { body: graph },
      "/api/ai/status": { body: { available: false, mode: "unavailable", message: "no key" } },
    });
    renderWithProviders(<DemoLabPage />);
    await waitFor(() => expect(screen.getByRole("button", { name: /Inject error/ })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: /Inject error/ }));
    expect(await screen.findByLabelText("Data flow")).toHaveTextContent("raw.orders");
    expect(screen.getByLabelText("Data flow")).toHaveTextContent("core.orders");
    await userEvent.click(screen.getByRole("button", { name: /Apply fix and re-check/ }));
    expect(await screen.findByText(/Fault fixed and verified by PostgreSQL/)).toBeInTheDocument();
    expect(screen.getByText("After fix", { selector: "th" })).toBeInTheDocument();
    expect(screen.getByText(/Fixed and verified/, { selector: "span" })).toBeInTheDocument();
    const post = calls.find((c) => c.url === "/demo-api/runs/1/fix");
    expect(post?.init?.method).toBe("POST");
    expect(post?.init?.body).toBeUndefined();
  });
});
