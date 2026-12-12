import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Layout } from "../components/Layout";
import { AnalyticsPage } from "../pages/Analytics";
import { InvestigationsPage } from "../pages/Investigations";
import { OverviewPage } from "../pages/Overview";
import { aiResponse, overview } from "./fixtures";
import { mockApi, renderWithProviders } from "./utils";

const aiAvailable = { body: { provider: "anthropic", mode: "ai", available: true, model: "claude-opus-5-5", message: null } };
const aiUnavailable = { body: { provider: "anthropic", mode: "unavailable", available: false, model: null, message: "ANTHROPIC_API_KEY is not set." } };

const rules = {
  rules: [
    { rule_id: 2, contract_id: 1, contract_name: "c", rule_name: "order_id_unique", rule_type: "UNIQUE", column_name: "order_id", rule_parameters: {}, severity: "CRITICAL", is_active: true },
    { rule_id: 5, contract_id: 1, contract_name: "c", rule_name: "customer_reference_valid", rule_type: "FOREIGN_KEY", column_name: "customer_id",
      rule_parameters: { reference_schema: "core", reference_table: "customers", reference_column: "customer_id" }, severity: "CRITICAL", is_active: true },
  ],
  latest_status: overview.latest_rule_status,
};
const contracts = [{ contract_id: 1, contract_name: "c", schema_name: "raw", table_name: "orders", dataset: "raw.orders", description: null, is_active: true, created_at: "x" }];
const graph = { nodes: [{ node_id: 1, schema_name: "raw", object_name: "orders", dataset: "raw.orders", object_type: "TABLE", description: "Original orders" }], edges: [] };
const run34 = overview.recent_runs[0];
const basicRun = { ...run34, run_id: 20, rule_name: "duplicate_order_id", status: "PASS" as const, violation_count: 0, rule_id: null, rule_type: null, contract_id: null, contract_name: null, started_at: "2026-11-20T10:00:00Z" };
const runDetail = { run: run34, rule: rules.rules[0], violations: { items: [], total: 0, limit: 50, offset: 0 }, audit: [], impact: [{ run_id: 34, rule_name: "order_id_unique", violation_count: 1, affected_dataset: "core.orders", dependency_depth: 1 }], violation_records_missing: true };
const anomalies = {
  observations: [
    { observation_id: 6, metric_name: "practice_batch_row_count", source_table: "raw.orders", metric_value: 102000, observed_at: "2026-11-19T00:00:00Z", observation_type: "SYNTHETIC", notes: null },
    { observation_id: 7, metric_name: "practice_batch_row_count", source_table: "raw.orders", metric_value: 40000, observed_at: "2026-11-21T01:21:24Z", observation_type: "SYNTHETIC", notes: null, anomaly_id: 1, anomaly_type: "UNUSUALLY_LOW", z_score: -37.95 },
    { observation_id: 1, metric_name: "row_count", source_table: "raw.orders", metric_value: 99441, observed_at: "2026-11-20T00:00:00Z", observation_type: "ACTUAL", notes: null },
  ],
  baselines: [{ baseline_id: 1, metric_name: "practice_batch_row_count", source_table: "raw.orders", mean_value: 100000, stddev_value: 1581.14, min_value: 98000, max_value: 102000, sample_count: 5, calculated_at: "x" }],
  anomalies: overview.recent_anomalies,
  detection_threshold: { abs_z_score_gt: 3, source: "" },
};
const caseRow = { ...overview.recent_investigations[0], supported_count: 0, evidence_count: 1 };
const caseDetail = {
  case: caseRow, report: { source_table: "raw.orders", downstream_impact: [{ dataset: "core.orders", depth: 1 }, { dataset: "analytics.order_summary", depth: 2 }], upstream_lineage: [] },
  linked_run: null, referenced_observations: [anomalies.observations[2]],
  hypotheses: [{ hypothesis_id: 1, case_id: 1, hypothesis_code: "STATISTICAL_OUTLIER", hypothesis_description: "The observation differs from its baseline", result: "INCONCLUSIVE", evaluated_at: "x" }],
  evidence: [{ evidence_id: 1, case_id: 1, hypothesis_id: 1, evidence_type: "SQL_DIAGNOSTIC", source_table: "raw.orders", record_key: null, evidence_data: { status: "NO_BASELINE" }, collected_at: "x" }],
};
const lineageDs = { node: graph.nodes[0], upstream: [], downstream: [{ affected_dataset: "core.orders", dependency_depth: 1 }], recent_runs: [], impact_is_potential: true };

describe("Navigation", () => {
  it("has exactly four pages", () => {
    mockApi({ "/health": { body: { status: "healthy", read_only_session: true } } });
    renderWithProviders(<Layout><div /></Layout>);
    const links = within(screen.getAllByRole("navigation", { name: "Main" })[0]).getAllByRole("link");
    expect(links.map((l) => l.textContent?.trim())).toEqual(["Overview", "Investigations", "Demo Lab", "Business Analytics (Beta)"]);
  });
});

describe("Overview", () => {
  const routes = {
    "/overview": { body: overview }, "/quality/rules": { body: rules }, "/quality/contracts": { body: contracts },
    "/quality/runs/34": { body: runDetail },
    "/quality/runs": (url: string) => ({ body: url.includes("rule_name") ? { items: [run34], total: 1, limit: 50, offset: 0 } : { items: [run34, basicRun], total: 2, limit: 200, offset: 0 } }),
    "/anomalies": { body: anomalies }, "/investigations/1": { body: caseDetail }, "/investigations": { body: [caseRow] },
    "/lineage/graph": { body: graph }, "/lineage/dataset": { body: lineageDs }, "/ai/status": aiUnavailable,
  };

  it("shows every check with its real status", async () => {
    mockApi(routes);
    renderWithProviders(<OverviewPage />);
    expect(screen.getByText("DataDoc — PostgreSQL Data Quality & Investigation")).toBeInTheDocument();
    expect(screen.queryByText("Recorded anomalies")).not.toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "Dataset quality checks" });
    expect(within(table).getByText("order_id_unique")).toBeInTheDocument();
    // Never run → "Not run", not "Passed".
    expect(within(table).getByText("customer_reference_valid").closest("tr")).toHaveTextContent("Not run");
    expect(within(table).getByText("duplicate_order_id").closest("tr")).toHaveTextContent("Basic check");
    // Statistical metric checks are out of scope and not listed.
    expect(within(table).queryByText("practice_batch_row_count")).not.toBeInTheDocument();
    expect(within(table).queryByText(/z = /)).not.toBeInTheDocument();
    expect(within(table).getByText("customer_reference_valid").closest("tr")).toHaveTextContent("FOREIGN KEY");
    // Plain names, real identifiers, and the payment diagnostic shown as Not Run (no recorded run).
    expect(within(table).getByText("Unique Order IDs")).toBeInTheDocument();
    expect(within(table).getByText("Duplicate Orders")).toBeInTheDocument();
    expect(within(table).getByText(/rule #2 · run #34/)).toBeInTheDocument();
    expect(within(table).getByText("Payment Integrity").closest("tr")).toHaveTextContent("Not run");
  });

  it("opens a check's details with SQL logic, result, records and history", async () => {
    mockApi(routes);
    renderWithProviders(<OverviewPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Unique Order IDs" }));
    const dialog = await screen.findByRole("dialog", { name: "Check details" });
    for (const q of ["What is being checked?", "How does PostgreSQL check it?", "What was the result?", "Which records failed?", "Why does it matter?"]) {
      expect(within(dialog).getByText(new RegExp(q.replace("?", "\\?")))).toBeInTheDocument();
    }
    expect(within(dialog).getByText("monitoring.evaluate_contract_rule(2)")).toBeInTheDocument();
    expect(within(dialog).getByText(/no rows were stored in monitoring.rule_violations/)).toBeInTheDocument();
    expect(await within(dialog).findByText(/View Monitoring History \(1 runs\)/)).toBeInTheDocument();
    expect(within(dialog).getByText(/View Violation Records/)).toBeInTheDocument();
  });

  it("shows the interactive lineage section and no anomaly tab", async () => {
    mockApi(routes);
    renderWithProviders(<OverviewPage />);
    expect(screen.getByRole("heading", { name: "Data Lineage" })).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: /anomal/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Detected anomalies" })).not.toBeInTheDocument();
  });
});

describe("Investigations", () => {
  const ruleCase = { ...caseRow, case_id: 7, run_id: 34, investigation_type: "DUPLICATE_ORDERS", root_cause_category: "RAW_DUPLICATE_DETECTED",
    summary: "Duplicate order_id values found in raw.orders", supported_count: 1 };
  const ruleCaseDetail = {
    ...caseDetail, case: ruleCase, linked_run: run34, referenced_observations: [],
    hypotheses: [{ hypothesis_id: 13, case_id: 7, hypothesis_code: "RAW_DUPLICATES_EXIST", hypothesis_description: "Duplicate order IDs exist in the raw layer", result: "SUPPORTED", evaluated_at: "x" }],
    evidence: [{ evidence_id: 13, case_id: 7, hypothesis_id: 13, evidence_type: "SQL_DIAGNOSTIC", source_table: "raw.orders", record_key: null, evidence_data: { raw_duplicate_keys: 1 }, collected_at: "x" }],
  };
  const routes = {
    "/quality/runs/34": { body: runDetail },
    "/quality/runs": { body: { items: [run34, { ...run34, run_id: 35 }], total: 2, limit: 100, offset: 0 } },
    "/investigations/7": { body: ruleCaseDetail }, "/investigations/1": { body: caseDetail },
    "/investigations": { body: [ruleCase, caseRow] },
    "/lineage/dataset": { body: lineageDs },
  };

  it("lists data quality cases and failed checks, hides metric cases, and tells a case's story", async () => {
    mockApi({ ...routes, "/ai/status": aiUnavailable });
    renderWithProviders(<InvestigationsPage />, "/investigations?item=case:7");
    const list = await screen.findByRole("list", { name: "Issue list" });
    // Run 34 belongs to case 7; run 35 has no case; metric case #1 is hidden.
    expect(within(list).getAllByRole("button").length).toBe(2);
    expect(within(list).queryByText(/case #1\b/)).not.toBeInTheDocument();
    for (const s of ["Problem detected", "SQL detection logic", "Root-cause investigation", "Downstream impact", "AI Data Doctor"]) expect(await screen.findByText(s)).toBeInTheDocument();
    expect(screen.getAllByText("RAW_DUPLICATES_EXIST").length).toBeGreaterThan(0);
    expect(screen.queryByText(/Historical case|baseline|z-score/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View monitoring result in Overview/ })).toHaveAttribute("href", "/?run=34");
    expect(screen.getByRole("link", { name: /View lineage graph in Overview/ })).toHaveAttribute("href", "/?tab=lineage");
    await userEvent.selectOptions(screen.getByLabelText("Type"), "Failed check");
    expect(within(list).getAllByRole("button").length).toBe(2);
  });

  it("does not show a metric case even when linked directly", async () => {
    mockApi({ ...routes, "/ai/status": aiUnavailable });
    renderWithProviders(<InvestigationsPage />, "/investigations?item=case:1");
    expect(await screen.findByText("Item not available")).toBeInTheDocument();
  });

  it("calls the AI only after Explain Investigation with AI is clicked", async () => {
    const { calls } = mockApi({ ...routes, "/ai/status": aiAvailable, "/ai/explain": { body: aiResponse({ context_type: "investigation", context_id: "7" }) } });
    renderWithProviders(<InvestigationsPage />, "/investigations?item=case:7");
    const btn = await screen.findByRole("button", { name: /Explain Investigation with AI/ });
    expect(calls.some((c) => c.url === "/api/ai/explain")).toBe(false);
    await userEvent.click(btn);
    expect(await screen.findByText("The uniqueness check on order_id failed once.")).toBeInTheDocument();
  });

  it("links a failed check without a case to its monitoring result", async () => {
    mockApi({ ...routes, "/quality/runs/35": { body: { ...runDetail, run: { ...run34, run_id: 35 } } }, "/ai/status": aiUnavailable });
    renderWithProviders(<InvestigationsPage />, "/investigations?item=run:35");
    expect(await screen.findByText("No investigation case has been recorded for this issue.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /View monitoring result in Overview/ })).toHaveAttribute("href", "/?run=35");
  });

  it("shows an empty state when nothing is stored", async () => {
    mockApi({ "/quality/runs": { body: { items: [], total: 0, limit: 100, offset: 0 } }, "/investigations": { body: [caseRow] } });
    renderWithProviders(<InvestigationsPage />);
    expect(await screen.findByText("No issues recorded")).toBeInTheDocument();
  });
});

describe("Business Analytics", () => {
  it("shows four KPIs and the charts", async () => {
    mockApi({
      "/analytics/summary": { body: { totals: { total_orders: 99441, delivered_orders: 96478, canceled_orders: 625, revenue: 15422461.77, first_order_date: "2016-09-04", last_order_date: "2018-10-17", days: 634, average_order_value: 159.86 }, status_distribution: [{ order_status: "delivered", orders: 96478 }], sources: {} } },
      "/analytics/daily": { body: [] }, "/analytics/monthly": { body: { rows: [], note: "" } },
    });
    renderWithProviders(<AnalyticsPage />);
    expect(screen.getByText("Beta")).toBeInTheDocument();
    expect(await screen.findByText("99,441")).toBeInTheDocument();
    expect(screen.queryByText("Canceled")).not.toBeInTheDocument();
  });
});

describe("Overview payment integrity", () => {
  it("opens the payment diagnostic as Not Run with its SQL logic hidden", async () => {
    mockApi({
      "/overview": { body: overview }, "/quality/rules": { body: rules }, "/quality/contracts": { body: contracts },
      "/quality/runs": { body: { items: [run34], total: 1, limit: 200, offset: 0 } }, "/anomalies": { body: anomalies },
      "/investigations": { body: [] }, "/lineage/graph": { body: graph },
    });
    renderWithProviders(<OverviewPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Payment Integrity" }));
    const dialog = await screen.findByRole("dialog", { name: "Check details" });
    expect(within(dialog).getByText(/No payment integrity run is recorded/)).toBeInTheDocument();
    expect(within(dialog).getByText("View SQL Logic").closest("details")).not.toHaveAttribute("open");
  });
});
