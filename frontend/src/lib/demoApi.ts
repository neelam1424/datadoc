import { ApiError } from "./api";
import type { AIResponse, DemoPreview, DemoRunDetail, DemoRunRow, DemoScenario, DemoScenarioCode, DemoStatus } from "./types";

/** Client for the separate Demo Lab service (DEMO / TEST DATA only). */
const BASE = "/demo-api";

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: { Accept: "application/json", "Content-Type": "application/json" }, ...init });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (typeof body?.detail === "string") detail = body.detail;
    } catch { /* non-JSON */ }
    throw new ApiError(res.status, detail);
  }
  return res.json() as Promise<T>;
}

export const demoApi = {
  status: () => call<DemoStatus>("/status"),
  scenarios: () => call<DemoScenario[]>("/scenarios"),
  runs: () => call<DemoRunRow[]>("/runs"),
  run: (id: number) => call<DemoRunDetail>(`/runs/${id}`),
  /** Read-only: the current demo record or baseline the scenario would change. */
  preview: (code: DemoScenarioCode) => call<DemoPreview>(`/scenarios/${code}/preview`),
  /** Runs one allowlisted scenario by code. No SQL is ever sent. */
  runScenario: (code: DemoScenarioCode) => call<DemoRunDetail>(`/scenarios/${code}/run`, { method: "POST" }),
  /** Restore the injected value at the source, then re-run the same rule and diagnostic (demo DB only). */
  fix: (id: number) => call<DemoRunDetail>(`/runs/${id}/fix`, { method: "POST" }),
  reset: () => call<DemoStatus & { reset: boolean }>("/reset", { method: "POST" }),
  explain: (id: number, question?: string) =>
    call<AIResponse>(`/runs/${id}/explain`, { method: "POST", body: JSON.stringify({ question: question || null }) }),
};
