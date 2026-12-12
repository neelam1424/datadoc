export type RunStatus = "PASS" | "FAIL" | "ERROR" | "RUNNING";
export type Json = Record<string, unknown>;

export interface Page<T> { items: T[]; total: number; limit: number; offset: number }

export interface OverviewCounts {
  monitored_datasets: number; lineage_datasets: number; total_contracts: number; active_contracts: number;
  total_rules: number; active_rules: number; total_runs: number; passed_runs: number; failed_runs: number;
  error_runs: number; running_runs: number; recorded_violation_count: number; stored_violation_records: number;
  rejected_records: number; metric_observations: number; recorded_anomalies: number; investigation_cases: number;
  last_run_at: string | null;
}

export interface RuleStatus {
  rule_id: number; rule_name: string; rule_type: string; column_name: string; severity: string;
  is_active: boolean; contract_id: number; contract_name: string; dataset: string;
  latest_run_id: number | null; latest_status: RunStatus | null; latest_violation_count: number | null;
  latest_started_at: string | null; latest_completed_at: string | null;
}

export interface QualityScore {
  score_id: number; contract_id: number; contract_name: string; total_rules: number; passed_rules: number;
  failed_rules: number; quality_score: number; calculated_at: string;
}

export interface TimelinePoint {
  run_date: string; total_runs: number; passed_runs: number; failed_runs: number; error_runs: number;
  recorded_violations: number;
}

export interface Run {
  run_id: number; rule_name: string; source_table: string; status: RunStatus; violation_count: number;
  started_at: string; completed_at: string | null; error_message: string | null; rule_id: number | null;
  rule_type: string | null; severity: string | null; contract_id: number | null; contract_name: string | null;
  stored_violation_records: number;
}

export interface Anomaly {
  anomaly_id: number; observation_id: number; baseline_id: number; metric_name: string; source_table: string;
  observed_value: number; expected_mean: number; z_score: number; anomaly_type: string; detected_at: string;
  observed_at: string | null; observation_type: string | null; notes: string | null;
  baseline_stddev?: number | null; baseline_sample_count?: number | null;
}

export interface Case {
  case_id: number; run_id: number | null; investigation_type: string; source_table: string; status: string;
  root_cause_category: string | null; summary: string | null; created_at: string; completed_at: string | null;
  hypothesis_count?: number; supported_count?: number; inconclusive_count?: number; evidence_count?: number;
}

export interface Overview {
  counts: OverviewCounts; latest_rule_status: RuleStatus[]; latest_scores: QualityScore[];
  run_timeline: TimelinePoint[]; recent_runs: Run[]; recent_anomalies: Anomaly[]; recent_investigations: Case[];
}

export interface Contract {
  contract_id: number; contract_name: string; schema_name: string; table_name: string; dataset: string;
  description: string | null; is_active: boolean; created_at: string; rule_count?: number;
}

export interface Rule {
  rule_id: number; contract_id: number; contract_name: string; rule_name: string; rule_type: string;
  column_name: string; rule_parameters: Json; severity: string; is_active: boolean;
}

export interface Violation {
  violation_id: number; run_id: number; rule_name: string; source_table: string; record_key: string;
  violation_type: string; violation_details: Json | null; detected_at: string;
}

export interface AuditRow {
  audit_id: number; run_id: number; old_status: string | null; new_status: string; changed_at: string; changed_by: string;
}

export interface ImpactRow { run_id: number; rule_name: string; violation_count: number; affected_dataset: string; dependency_depth: number }

export interface RunDetail {
  run: Run; rule: Rule | null; violations: Page<Violation>; audit: AuditRow[]; impact: ImpactRow[];
  violation_records_missing: boolean;
}

export interface DailyKpi {
  order_date: string; total_orders: number; delivered_orders: number; canceled_orders: number;
  customer_records: number; revenue: number; average_order_value: number | null;
}

export interface AnalyticsSummary {
  totals: {
    total_orders: number; delivered_orders: number; canceled_orders: number; revenue: number;
    first_order_date: string | null; last_order_date: string | null; days: number; average_order_value: number | null;
  };
  status_distribution: { order_status: string; orders: number }[];
  sources: Record<string, string>;
}

export interface MonthlyRow { month: string; total_orders: number; delivered_orders: number; revenue: number | null }

export interface LineageNode { node_id: number; schema_name: string; object_name: string; dataset: string; object_type: string; description: string | null }
export interface LineageEdge { edge_id: number; upstream_node_id: number; downstream_node_id: number; relationship_type: string }
export interface LineageDataset {
  node: LineageNode; upstream: { source_dataset: string; dependency_depth: number }[];
  downstream: { affected_dataset: string; dependency_depth: number }[];
  recent_runs: { run_id: number; rule_name: string; status: RunStatus; violation_count: number; started_at: string }[];
  impact_is_potential: boolean;
}

export interface Observation {
  observation_id: number; metric_name: string; source_table: string; metric_value: number; observed_at: string;
  observation_type: string; notes: string | null; anomaly_id?: number | null; z_score?: number | null; anomaly_type?: string | null;
}

export interface Hypothesis { hypothesis_id: number; case_id: number; hypothesis_code: string; hypothesis_description: string; result: string; evaluated_at: string }
export interface Evidence { evidence_id: number; case_id: number; hypothesis_id: number | null; evidence_type: string; source_table: string | null; record_key: string | null; evidence_data: Json | null; collected_at: string }
export interface CaseReport {
  case_id: number; monitoring_run_id: number | null; investigation_type: string; source_table: string; status: string;
  root_cause_category: string | null; summary: string | null; created_at: string; completed_at: string | null;
  hypotheses: { hypothesis_code: string; description: string; result: string; evaluated_at: string; evidence: { evidence_id: number; source_table: string; data: Json; collected_at: string }[] }[];
  upstream_lineage: { dataset: string; depth: number }[]; downstream_impact: { dataset: string; depth: number }[];
  impact_is_potential: boolean;
}
export interface CaseDetail {
  case: Case; report: CaseReport | null; hypotheses: Hypothesis[]; evidence: Evidence[];
  linked_run: Run | null; referenced_observations: Observation[];
}

// ---------------------------------------------------------------- AI
export type ContextType = "overview" | "run" | "investigation" | "anomaly" | "lineage" | "contract" | "analytics";

export interface AIStatus { provider: string; mode: "ai" | "demo" | "unavailable"; available: boolean; model: string | null; message: string | null }

export interface EvidenceStatement { statement: string; evidence_refs: string[] }
export interface AIAnalysis {
  /** Plain-language summary shown first. Optional so older responses still render. */
  problem?: string; reason?: string; data_path?: string[]; data_link?: string; solution_steps?: string[];
  /** SQL shown as text for a human to review; never executed by DataDoc. */
  solution_sql?: { step: string; kind: "check" | "fix"; sql: string }[];
  answer: string; issue_summary: string; evidence_findings: EvidenceStatement[];
  possible_causes: { cause: string; likelihood: "supported" | "plausible" | "speculative"; reasoning: string; evidence_refs: string[] }[];
  supported_findings: EvidenceStatement[]; uncertainty: string[];
  business_impact: { impact: string; affected_datasets: string[]; certainty: "confirmed" | "potential" }[];
  next_investigation_steps: string[];
  corrective_actions: { action: string; rationale: string; requires_human_approval: boolean }[];
  risks_and_precautions: string[];
}
export interface AIResponse {
  mode: "ai" | "demo"; provider: string; model: string | null; context_type: ContextType; context_id: string | null;
  context_title: string; question: string | null; generated_at: string; analysis: AIAnalysis;
  grounding: {
    allowed_ref_count: number; cited_refs: string[]; unknown_refs: string[]; uncited_statements: string[];
    downgraded_causes: string[]; contains_sql_write_statement: boolean; is_grounded: boolean; removed_sql?: string[];
  };
  disclaimer: string; request_id: string | null; served_by_fallback: boolean;
}
export interface ChatTurn { role: "user" | "assistant"; content: string }

// ---------------------------------------------------------------- Demo Lab
export type DemoScenarioCode = "DUPLICATE_ORDER" | "MISSING_CUSTOMER" | "ORPHAN_PAYMENT" | "METRIC_ANOMALY";

export interface DemoScenario {
  code: DemoScenarioCode; title: string; description: string; fault: string; expected_rule_failure: string;
  affected_dataset: string; functions_called: string[]; expected_hypotheses: Record<string, string>;
  source_test: string; notes: string[];
}

export interface DemoStatus {
  label: string; is_demo: boolean; database: string; environment: string; source_database: string;
  baseline_created_at: string; scenario_runs: number; duplicate_order_keys: number; fault_customer_rows: number;
  fault_payment_rows: number; fault_observations: number; rule_runs: number; investigation_cases: number; raw_orders: number;
}

export interface DemoRunRow {
  demo_run_id: number; scenario_code: DemoScenarioCode; status: "RUNNING" | "COMPLETED" | "FAILED";
  fault_details: Json | null; monitoring_run_id: number | null; observation_id: number | null;
  anomaly_result: string | null; case_id: number | null; error_message: string | null;
  started_at: string; completed_at: string | null;
}

export interface DemoRunDetail {
  demo_run: DemoRunRow;
  monitoring: { run: Run; rule: Rule | null; violations: Violation[]; audit: AuditRow[]; impact: ImpactRow[] } | null;
  /** Output of the backend's statistical metric scenario; not used by the UI (out of project scope). */
  anomaly: unknown;
  /** Fix-and-verify result: the injected value restored at the source and the same rule re-run. */
  fix: DemoFix | null;
  investigation: { case: Case; report: CaseReport | null; hypotheses: Hypothesis[]; evidence: Evidence[] } | null;
}

export interface DemoPreview {
  table: string; record: Json | null; field: string; new_value: unknown;
  checks: { label: string; value: unknown }[];
}

export interface DemoFix {
  demo_run_id: number; fix_action: string; restored_rows: number; verify_run_id: number | null;
  verify_status: string | null; verify_violations: number | null; diagnostic_after: Json | null; fixed_at: string;
  verify_run: Run | null; verify_violations_rows: Violation[] | null;
}
