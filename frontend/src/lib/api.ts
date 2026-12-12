import type {
  AIResponse, AIStatus, AnalyticsSummary, Case, CaseDetail, ChatTurn, Contract, ContextType,
  DailyKpi, LineageDataset, LineageEdge, LineageNode, MonthlyRow, Page, Rule, RuleStatus, Run, RunDetail,
} from "./types";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const BASE = "/api";

function qs(params?: Record<string, unknown>): string {
  if (!params) return "";
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  }
  const out = s.toString();
  return out ? `?${out}` : "";
}

async function parseError(res: Response): Promise<ApiError> {
  let detail = `${res.status} ${res.statusText}`;
  try {
    const body = await res.json();
    if (typeof body?.detail === "string") detail = body.detail;
    else if (Array.isArray(body?.detail)) detail = body.detail.map((d: { msg?: string }) => d.msg).join("; ");
  } catch {
    /* non-JSON error */
  }
  return new ApiError(res.status, detail);
}

export async function get<T>(path: string, params?: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${BASE}${path}${qs(params)}`, { headers: { Accept: "application/json" } });
  if (!res.ok) throw await parseError(res);
  return res.json() as Promise<T>;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await parseError(res);
  return res.json() as Promise<T>;
}

export interface RunFilters {
  status?: string; rule_name?: string; source_table?: string; severity?: string; contract_id?: number | string;
  date_from?: string; date_to?: string; search?: string; limit?: number; offset?: number;
}

export const api = {
  health: () => get<{ status: string; read_only_session: boolean; db_user: string; dedicated_readonly_role: boolean }>("/health"),
  contracts: () => get<Contract[]>("/quality/contracts"),
  rules: (contract_id?: number) => get<{ rules: Rule[]; latest_status: RuleStatus[] }>("/quality/rules", { contract_id }),
  runs: (f: RunFilters) => get<Page<Run>>("/quality/runs", f as Record<string, unknown>),
  run: (id: number) => get<RunDetail>(`/quality/runs/${id}`),
  analyticsSummary: (date_from?: string, date_to?: string) => get<AnalyticsSummary>("/analytics/summary", { date_from, date_to }),
  analyticsDaily: (date_from?: string, date_to?: string) => get<DailyKpi[]>("/analytics/daily", { date_from, date_to }),
  analyticsMonthly: () => get<{ rows: MonthlyRow[]; note: string }>("/analytics/monthly"),
  lineageGraph: () => get<{ nodes: LineageNode[]; edges: LineageEdge[] }>("/lineage/graph"),
  lineageDataset: (schema_name: string, object_name: string) => get<LineageDataset>("/lineage/dataset", { schema_name, object_name }),
  investigations: () => get<Case[]>("/investigations"),
  investigation: (id: number) => get<CaseDetail>(`/investigations/${id}`),
  aiStatus: () => get<AIStatus>("/ai/status"),
  aiExplain: (body: { context_type: ContextType; context_id?: string | null; question?: string; history?: ChatTurn[] }) =>
    post<AIResponse>("/ai/explain", body),
};

/** Downloads an investigation report. When `ai` is given it is embedded (labelled as AI) in the file. */
export async function downloadReport(caseId: number, format: "json" | "pdf", ai?: AIResponse | null): Promise<void> {
  const url = `${BASE}/reports/investigations/${caseId}?format=${format}`;
  const res = ai
    ? await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ai }) })
    : await fetch(url);
  if (!res.ok) throw await parseError(res);
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = `datadoc-case-${caseId}${ai ? "-with-ai" : ""}.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
