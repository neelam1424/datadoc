import type { AIResponse, Overview } from "../lib/types";

export const overview: Overview = {
  counts: {
    monitored_datasets: 1, lineage_datasets: 7, total_contracts: 1, active_contracts: 1, total_rules: 5, active_rules: 5,
    total_runs: 31, passed_runs: 30, failed_runs: 1, error_runs: 0, running_runs: 0, recorded_violation_count: 1,
    stored_violation_records: 0, rejected_records: 0, metric_observations: 7, recorded_anomalies: 1, investigation_cases: 1,
    last_run_at: "2026-11-21T23:02:53Z",
  },
  latest_rule_status: [
    { rule_id: 2, rule_name: "order_id_unique", rule_type: "UNIQUE", column_name: "order_id", severity: "CRITICAL", is_active: true,
      contract_id: 1, contract_name: "olist_raw_orders_contract", dataset: "raw.orders", latest_run_id: 34, latest_status: "FAIL",
      latest_violation_count: 1, latest_started_at: "2026-11-21T23:02:53Z", latest_completed_at: null },
    { rule_id: 1, rule_name: "order_id_required", rule_type: "NOT_NULL", column_name: "order_id", severity: "CRITICAL", is_active: true,
      contract_id: 1, contract_name: "olist_raw_orders_contract", dataset: "raw.orders", latest_run_id: 23, latest_status: "PASS",
      latest_violation_count: 0, latest_started_at: "2026-11-21T01:23:28Z", latest_completed_at: null },
  ],
  latest_scores: [{ score_id: 2, contract_id: 1, contract_name: "olist_raw_orders_contract", total_rules: 5, passed_rules: 5, failed_rules: 0, quality_score: 100, calculated_at: "2026-11-21T01:23:28Z" }],
  run_timeline: [{ run_date: "2026-11-21", total_runs: 9, passed_runs: 8, failed_runs: 1, error_runs: 0, recorded_violations: 1 }],
  recent_runs: [{ run_id: 34, rule_name: "order_id_unique", source_table: "raw.orders", status: "FAIL", violation_count: 1,
    started_at: "2026-11-21T23:02:53Z", completed_at: null, error_message: null, rule_id: 2, rule_type: "UNIQUE", severity: "CRITICAL",
    contract_id: 1, contract_name: "olist_raw_orders_contract", stored_violation_records: 0 }],
  recent_anomalies: [{ anomaly_id: 1, observation_id: 7, baseline_id: 1, metric_name: "practice_batch_row_count", source_table: "raw.orders",
    observed_value: 40000, expected_mean: 100000, z_score: -37.95, anomaly_type: "UNUSUALLY_LOW", detected_at: "2026-11-21T01:21:35Z",
    observed_at: null, observation_type: "SYNTHETIC", notes: null }],
  recent_investigations: [{ case_id: 1, run_id: null, investigation_type: "METRIC_ANOMALY", source_table: "raw.orders", status: "COMPLETED",
    root_cause_category: "METRIC_DEVIATION", summary: "s", created_at: "2026-11-21T22:58:06Z", completed_at: null, hypothesis_count: 2, inconclusive_count: 2 }],
};

export const aiResponse = (over: Partial<AIResponse> = {}): AIResponse => ({
  mode: "ai", provider: "anthropic", model: "claude-opus-5-5", context_type: "run", context_id: "34",
  context_title: "Run 34", question: "Why?", generated_at: "2026-11-26T10:00:00Z", request_id: "req_1", served_by_fallback: false,
  disclaimer: "AI interpretation generated from stored database results.",
  analysis: {
    answer: "The uniqueness check on order_id failed once.",
    issue_summary: "Duplicate order_id detected.",
    evidence_findings: [{ statement: "Run 34 status FAIL", evidence_refs: ["run:34"] }],
    possible_causes: [{ cause: "Re-ingested batch", likelihood: "plausible", reasoning: "Consistent with one duplicate", evidence_refs: ["run:34"] }],
    supported_findings: [],
    uncertainty: ["No violation rows are stored."],
    business_impact: [{ impact: "Order counts could be overstated", affected_datasets: ["analytics.daily_kpis"], certainty: "potential" }],
    next_investigation_steps: ["Inspect raw.orders for repeated keys."],
    corrective_actions: [{ action: "Add ingestion dedup", rationale: "Prevents repeats", requires_human_approval: true }],
    risks_and_precautions: ["Back up before changes."],
  },
  grounding: { allowed_ref_count: 10, cited_refs: ["run:34"], unknown_refs: [], uncited_statements: [], downgraded_causes: [],
    contains_sql_write_statement: false, is_grounded: true },
  ...over,
});
