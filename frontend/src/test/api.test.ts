import { describe, expect, it } from "vitest";
import { api, ApiError } from "../lib/api";
import { mockApi } from "./utils";

describe("api client", () => {
  it("builds query strings and skips empty filters", async () => {
    const { calls } = mockApi({ "/quality/runs": { body: { items: [], total: 0, limit: 15, offset: 0 } } });
    await api.runs({ status: "FAIL", search: "", severity: undefined, limit: 15, offset: 0 });
    expect(calls[0].url).toBe("/api/quality/runs?status=FAIL&limit=15&offset=0");
  });

  it("only uses GET for data endpoints", async () => {
    const { calls } = mockApi({ "/quality/contracts": { body: [] }, "/lineage/graph": { body: { nodes: [], edges: [] } } });
    await api.contracts();
    await api.lineageGraph();
    expect(calls.every((c) => !c.init || !c.init.method || c.init.method === "GET")).toBe(true);
  });

  it("surfaces backend error details as ApiError", async () => {
    mockApi({ "/quality/contracts": { status: 503, body: { detail: "Database unavailable" } } });
    await expect(api.contracts()).rejects.toMatchObject({ status: 503, message: "Database unavailable" });
    await expect(api.contracts()).rejects.toBeInstanceOf(ApiError);
  });

  it("sends only a context reference to the AI endpoint", async () => {
    const { calls } = mockApi({ "/ai/explain": { body: {} } });
    await api.aiExplain({ context_type: "run", context_id: "34", question: "why?" });
    expect(calls[0].init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ context_type: "run", context_id: "34", question: "why?" });
  });
});
