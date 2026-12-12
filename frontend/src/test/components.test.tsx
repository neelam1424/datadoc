import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AIExplanation } from "../components/AIExplanation";
import { EmptyState, ErrorState, StatusBadge } from "../components/ui";
import { ApiError } from "../lib/api";
import { aiResponse } from "./fixtures";

describe("ui primitives", () => {
  it("status badges always carry a text label (never colour alone)", () => {
    render(<><StatusBadge status="FAIL" /><StatusBadge status="INCONCLUSIVE" /></>);
    expect(screen.getByText("FAIL")).toBeInTheDocument();
    expect(screen.getByText("INCONCLUSIVE")).toBeInTheDocument();
  });

  it("renders empty and error states", () => {
    render(<><EmptyState title="Nothing here" /><ErrorState error={new ApiError(503, "Database unavailable")} /></>);
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load data (503)");
  });
});

describe("AIExplanation", () => {
  it("separates database evidence from AI interpretation and recommendations", () => {
    render(<AIExplanation response={aiResponse()} />);
    expect(screen.getByText(/AI interpretation · claude-opus-5-5/)).toBeInTheDocument();
    expect(screen.getAllByText("Database evidence").length).toBeGreaterThan(0);
    expect(screen.getAllByText("AI recommendation").length).toBeGreaterThan(0);
    expect(screen.getAllByText("run:34", { selector: "span" }).length).toBe(2);
    expect(screen.getByText(/Requires human approval · not executed/)).toBeInTheDocument();
    expect(screen.getByText("Grounding check passed")).toBeInTheDocument();
  });

  it("shows the four plain-language parts first: problem, reason, data link, solution", () => {
    const r = aiResponse();
    r.analysis = { ...r.analysis, problem: "One order appears twice.", reason: "The same batch was loaded twice.",
      data_path: ["raw.orders", "core.orders", "analytics.daily_kpis"], data_link: "Daily order counts could be too high.",
      solution_steps: ["Remove the extra copy at the source.", "Re-run the uniqueness check."] };
    render(<AIExplanation response={r} />);
    for (const t of ["Problem", "Reason", "How the data is linked", "Solution"]) expect(screen.getByRole("region", { name: t })).toBeInTheDocument();
    expect(screen.getByText("One order appears twice.")).toBeInTheDocument();
    expect(screen.getByText("The same batch was loaded twice.")).toBeInTheDocument();
    expect(screen.getByText("core.orders")).toBeInTheDocument();
    expect(screen.getByText("Re-run the uniqueness check.")).toBeInTheDocument();
    expect(screen.getByText(/Show technical details/)).toBeInTheDocument();
  });

  it("shows AI SQL suggestions as labelled, copyable text and reports removed unsafe SQL", () => {
    const r = aiResponse();
    r.analysis = { ...r.analysis, solution_sql: [
      { step: "Find the duplicated order.", kind: "check", sql: "SELECT order_id FROM raw.orders GROUP BY 1 HAVING COUNT(*) > 1;" },
      { step: "Restore the original id.", kind: "fix", sql: "UPDATE raw.orders SET order_id = 'zzz' WHERE order_id = 'aaa';" }] };
    r.grounding = { ...r.grounding, removed_sql: ["DROP TABLE raw.orders"] };
    render(<AIExplanation response={r} />);
    const sql = screen.getByLabelText("SQL solution");
    expect(sql).toHaveTextContent("Check");
    expect(sql).toHaveTextContent("Fix");
    expect(sql).toHaveTextContent("UPDATE raw.orders SET order_id = 'zzz'");
    expect(screen.getAllByRole("button", { name: /Copy/ }).length).toBe(2);
    expect(screen.getByText(/1 unsafe SQL suggestion\(s\) were removed/)).toBeInTheDocument();
    expect(screen.queryByText("Contains SQL write syntax")).not.toBeInTheDocument();
  });

  it("falls back to the detailed fields when the simple ones are missing", () => {
    render(<AIExplanation response={aiResponse()} />);
    expect(screen.getAllByText("Duplicate order_id detected.").length).toBeGreaterThan(0);
    expect(screen.getByText(/Re-ingested batch\. Consistent with one duplicate/)).toBeInTheDocument();
    expect(screen.getByText("Add ingestion dedup", { selector: "li" })).toBeInTheDocument();
  });

  it("labels demo mode as not AI and hides generated recommendations", () => {
    render(<AIExplanation response={aiResponse({ mode: "demo", provider: "demo", model: null, disclaimer: "DEMONSTRATION MODE: no AI model was called." })} />);
    expect(screen.getByText("Demonstration mode — not AI analysis")).toBeInTheDocument();
    expect(screen.queryByText("Possible causes")).not.toBeInTheDocument();
  });

  it("warns about ungrounded output and SQL write syntax", () => {
    const r = aiResponse();
    r.grounding = { ...r.grounding, is_grounded: false, unknown_refs: ["violation:999"], contains_sql_write_statement: true };
    render(<AIExplanation response={r} />);
    expect(screen.getByText("Grounding check: review needed")).toBeInTheDocument();
    expect(screen.getByText(/violation:999/)).toBeInTheDocument();
    expect(screen.getByText("Contains SQL write syntax")).toBeInTheDocument();
  });
});
