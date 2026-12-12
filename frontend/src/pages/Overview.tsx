import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { Fragment, useEffect, useMemo } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { CheckDrawer, type CheckTarget } from "../components/CheckDrawer";
import { LineageGraph } from "../components/LineageGraph";
import { EmptyState, ErrorState, LoadingBlock, StatusBadge, Table, Td, cx } from "../components/ui";
import { api } from "../lib/api";
import { fmtDateTime, fmtInt } from "../lib/format";
import { BASIC_CHECKS, PAYMENT_DIAGNOSTIC, RULE_TYPES, describeRule, ruleTitle } from "../lib/knowledge";
import type { Rule, Run } from "../lib/types";

interface Check {
  key: string; title: string; name: string; idLabel: string; kind: "Contract rule" | "Basic check" | "Diagnostic function";
  ruleType: string; dataset: string; what: string; status: string; violations: string; last: string | null; target: CheckTarget;
}

export function OverviewPage() {
  const [params, setParams] = useSearchParams();
  const { hash } = useLocation();
  const rules = useQuery({ queryKey: ["rules"], queryFn: () => api.rules() });
  const contracts = useQuery({ queryKey: ["contracts"], queryFn: api.contracts });
  const runs = useQuery({ queryKey: ["runs", { limit: 200 }], queryFn: () => api.runs({ limit: 200 }) });
  const cases = useQuery({ queryKey: ["cases"], queryFn: api.investigations });

  // Link runs to investigation cases using recorded IDs only.
  const caseByRun = new Map<number, number>((cases.data ?? []).filter((c) => c.run_id).map((c) => [c.run_id!, c.case_id]));
  const checks = useMemo(() => buildChecks(rules.data?.rules ?? [], contracts.data ?? [], runs.data?.items ?? [], runs.isError),
    [rules.data, contracts.data, runs.data, runs.isError]);

  // Drawer target from the URL: ?run=, ?check=<key>, or ?demo_run= (from Demo Lab).
  const runParam = Number(params.get("run")) || null;
  const demoParam = Number(params.get("demo_run")) || null;
  const checkParam = params.get("check");
  const target: CheckTarget | null = demoParam ? { kind: "demo", demoRunId: demoParam } : runParam ? { kind: "run", runId: runParam }
    : checkParam ? checks.find((c) => c.key === checkParam)?.target ?? null : null;
  const setParam = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v == null) next.delete(k); else next.set(k, v);
    setParams(next, { replace: true });
  };
  const open = (c: Check) => setParam(c.target.kind === "run" ? { run: String(c.target.runId), check: null, demo_run: null } : { check: c.key, run: null, demo_run: null });

  useEffect(() => {
    if (params.get("tab") === "lineage" || hash === "#lineage") setTimeout(() => document.getElementById("lineage")?.scrollIntoView?.({ behavior: "smooth" }), 150);
  }, [params, hash]);

  return (
    <div className="space-y-10">
      {/* A. Database workflow */}
      <section>
        <h1 className="text-2xl font-semibold tracking-tight">DataDoc — PostgreSQL Data Quality &amp; Investigation</h1>
        <p className="mt-1 text-sm text-ink-2">Validate data with SQL rules, investigate failures.</p>
        <div className="mt-4 flex flex-wrap items-stretch gap-2 text-xs" aria-label="Database schemas">
          {["raw", "core", "analytics"].map((s, i) => (
            <Fragment key={s}>
              <span className="rounded-md border border-line bg-surface px-3 py-1.5 font-mono">{s}</span>
              {i < 2 && <ArrowRight className="h-4 w-4 self-center text-ink-3" aria-hidden />}
            </Fragment>
          ))}
          <span className="ml-1 flex items-center gap-2 rounded-md border border-accent/40 bg-accent/5 px-3 py-1.5">
            <span className="font-mono font-medium text-accent">monitoring</span>
            <span className="text-ink-2">checks these datasets and stores rule runs, violations, lineage and investigations</span>
          </span>
        </div>
      </section>

      {/* C. Dataset quality checks */}
      <section aria-labelledby="checks-h">
        <h2 id="checks-h" className="text-lg font-semibold">Dataset Quality Checks</h2>
        {rules.isError ? <ErrorState error={rules.error} onRetry={() => rules.refetch()} /> : rules.isLoading || runs.isLoading ? <LoadingBlock rows={8} /> : !checks.length ? (
          <EmptyState title="No checks configured" />
        ) : (
          <div className="rounded-lg border border-line bg-surface px-4 py-1">
            <Table head={["Rule name", "Dataset / table", "Rule type", "What it checks", "Latest status", "Violations", "Last execution"]} caption="Dataset quality checks">
              {checks.map((k) => {
                const on = (k.target.kind === "run" && k.target.runId === runParam) || checkParam === k.key;
                return (
                  <tr key={k.key} onClick={() => open(k)} className={cx("cursor-pointer align-top", on ? "bg-accent/5" : "hover:bg-line/20")}>
                    <Td>
                      <button className="focus-ring text-left text-sm font-medium text-ink hover:text-accent" onClick={(e) => { e.stopPropagation(); open(k); }}>{k.title}</button>
                      <span className="block font-mono text-[11px] text-ink-2">{k.name}</span>
                      <span className="block text-[10px] text-ink-3">{k.kind} · {k.idLabel}</span>
                    </Td>
                    <Td className="font-mono text-[11px] text-ink-2">{k.dataset}</Td>
                    <Td className="whitespace-nowrap">{k.ruleType}</Td>
                    <Td className="max-w-[300px]">{k.what}</Td>
                    <Td><StatusBadge status={k.status} /></Td>
                    <Td className={cx("num", /^[1-9]/.test(k.violations) && "font-semibold text-critical")}>{k.violations}</Td>
                    <Td className="whitespace-nowrap text-ink-2">{k.last ? fmtDateTime(k.last) : "—"}</Td>
                  </tr>
                );
              })}
            </Table>
          </div>
        )}
      </section>

      {/* D. Data lineage */}
      <section id="lineage" className="scroll-mt-6" aria-labelledby="lineage-h">
        <h2 id="lineage-h" className="text-lg font-semibold">Data Lineage</h2>
        <p className="mb-3 mt-1 text-sm text-ink-2">Flow of data through the system.</p>
        <LineageGraph />
      </section>

      {target && (
        <CheckDrawer target={target} caseByRun={caseByRun}
          onClose={() => setParam({ run: null, check: null, demo_run: null })} onSelectRun={(id) => setParam({ run: String(id), check: null })} />
      )}
    </div>
  );
}

function buildChecks(rules: Rule[], contracts: { contract_id: number; dataset: string }[], runs: Run[], runsUnavailable: boolean): Check[] {
  const latest = new Map<string, Run>();
  for (const r of runs) { const cur = latest.get(r.rule_name); if (!cur || r.run_id > cur.run_id) latest.set(r.rule_name, r); }
  const out: Check[] = [];
  for (const r of rules) {
    const run = latest.get(r.rule_name);
    const dataset = contracts.find((c) => c.contract_id === r.contract_id)?.dataset ?? "—";
    out.push({
      key: `rule:${r.rule_id}`, title: ruleTitle(r), name: r.rule_name, idLabel: `rule #${r.rule_id}${run ? ` · run #${run.run_id}` : ""}`,
      kind: "Contract rule", ruleType: RULE_TYPES[r.rule_type]?.label ?? r.rule_type, dataset, what: describeRule(r),
      status: runsUnavailable ? "UNAVAILABLE" : run?.status ?? "NOT_RUN", violations: run ? fmtInt(run.violation_count) : "—", last: run?.started_at ?? null,
      target: run ? { kind: "run", runId: run.run_id } : { kind: "rule", rule: r, dataset },
    });
  }
  // Checks recorded in rule_runs that are not contract rules (Module 09 basic checks, test runs).
  for (const [name, run] of latest) {
    if (rules.some((r) => r.rule_name === name)) continue;
    out.push({
      key: `basic:${name}`, title: BASIC_CHECKS[name]?.title ?? name, name, idLabel: `run #${run.run_id}`, kind: "Basic check",
      ruleType: "SQL check function", dataset: run.source_table, what: BASIC_CHECKS[name]?.what ?? "Recorded monitoring check.",
      status: run.status, violations: fmtInt(run.violation_count), last: run.started_at, target: { kind: "run", runId: run.run_id },
    });
  }
  // Payment integrity is a diagnostic function; it appears as a check only through recorded runs.
  if (!latest.has("payment_integrity_test")) {
    out.push({
      key: "diag:payment", title: "Payment Integrity", name: "diagnose_payment_integrity()", idLabel: "no recorded run", kind: "Diagnostic function",
      ruleType: "SQL diagnostic", dataset: "raw.order_payments", what: PAYMENT_DIAGNOSTIC.what, status: runsUnavailable ? "UNAVAILABLE" : "NOT_RUN",
      violations: "—", last: null, target: { kind: "diagnostic" },
    });
  }
  return out;
}
