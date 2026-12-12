import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight, Bot, Check, ChevronRight, CircleHelp, Loader2, RotateCcw, ShieldCheck, Syringe, Wrench, X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { InlineAI } from "../components/InlineAI";
import { Button, CodeBlock, EmptyState, ErrorState, JsonBlock, LoadingBlock, StatusBadge, Table, Td, cx } from "../components/ui";
import { demoApi } from "../lib/demoApi";
import { fmtDateTime, fmtInt } from "../lib/format";
import { INVESTIGATION_FUNCTIONS, describeRule, ruleCondition } from "../lib/knowledge";
import type { DemoPreview, DemoRunDetail, DemoScenarioCode, DemoStatus } from "../lib/types";

interface Before { status: DemoStatus | null; preview: DemoPreview | null }

/** Data integrity scenarios shown in the UI (the backend's statistical metric scenario is hidden). */
const ORDER: DemoScenarioCode[] = ["MISSING_CUSTOMER", "DUPLICATE_ORDER", "ORPHAN_PAYMENT"];
const NAME: Record<string, string> = { MISSING_CUSTOMER: "Missing Customer", DUPLICATE_ORDER: "Duplicate Order", ORPHAN_PAYMENT: "Orphan Payment" };
const PLAIN: Record<string, string> = {
  MISSING_CUSTOMER: "An order will point to a customer who does not exist.",
  DUPLICATE_ORDER: "Two orders will share the same order ID.",
  ORPHAN_PAYMENT: "A payment will point to an order that does not exist.",
};
const FIELD: Record<string, string> = { MISSING_CUSTOMER: "customer_id", DUPLICATE_ORDER: "order_id", ORPHAN_PAYMENT: "order_id" };

/** Isolation is shown as confirmed only when the demo service reports the demo copy, never the original. */
const isIsolated = (s?: DemoStatus) => !!s && s.is_demo && s.environment === "DEMO" && s.database === "datadoc_demo" && s.database !== s.source_database;

export function DemoLabPage() {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["demo-status"], queryFn: demoApi.status, retry: 0 });
  const scenarios = useQuery({ queryKey: ["demo-scenarios"], queryFn: demoApi.scenarios, retry: 0 });
  const runs = useQuery({ queryKey: ["demo-runs"], queryFn: demoApi.runs, retry: 0 });
  const [selected, setSelected] = useState<DemoScenarioCode>("MISSING_CUSTOMER");
  const [detail, setDetail] = useState<DemoRunDetail | null>(null);
  const [before, setBefore] = useState<Before | null>(null);
  const [after, setAfter] = useState<DemoStatus | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);

  const refresh = () => ["demo-status", "demo-runs", "demo-preview"].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const scrollToResults = () => setTimeout(() => resultsRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }), 50);
  const run = useMutation({
    mutationFn: async (code: DemoScenarioCode) => {
      // Real "before" state, read just before the fault (read-only).
      const [s, p] = await Promise.all([demoApi.status().catch(() => null), demoApi.preview(code).catch(() => null)]);
      const d = await demoApi.runScenario(code);
      return { before: { status: s, preview: p }, d, after: await demoApi.status().catch(() => null) };
    },
    onMutate: () => { setDetail(null); setBefore(null); setAfter(null); scrollToResults(); },
    onSuccess: (r) => { setBefore(r.before); setAfter(r.after); setDetail(r.d); fix.reset(); refresh(); },
  });
  const reset = useMutation({ mutationFn: demoApi.reset, onSuccess: () => { setDetail(null); setBefore(null); setAfter(null); run.reset(); refresh(); } });
  const fix = useMutation({ mutationFn: (id: number) => demoApi.fix(id), onSuccess: (d) => { setDetail(d); refresh(); } });
  const open = useMutation({
    mutationFn: (id: number) => demoApi.run(id),
    onSuccess: (d) => { setBefore(null); setAfter(null); setDetail(d); setSelected(d.demo_run.scenario_code); fix.reset(); scrollToResults(); },
  });

  const [params] = useSearchParams();
  const linked = Number(params.get("run"));
  useEffect(() => {
    if (linked > 0) open.mutate(linked);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked]);

  const list = [...(scenarios.data ?? [])].filter((s) => ORDER.includes(s.code)).sort((a, b) => ORDER.indexOf(a.code) - ORDER.indexOf(b.code));
  const scenario = list.find((s) => s.code === selected) ?? list[0];
  const isolated = isIsolated(status.data);
  const ok = detail?.demo_run.status === "COMPLETED";
  const runFailed = run.isError || detail?.demo_run.status === "FAILED";

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold tracking-tight">Demo Lab</h1>
          <span className="rounded border border-warning/60 bg-warning/15 px-1.5 py-0.5 text-[11px] font-semibold tracking-wide">DEMO / TEST DATA</span>
        </div>
        <p className="text-sm text-ink-2">Inject an error on purpose, watch DataDoc find it, see the evidence, and fix it.</p>
      </header>

      {status.isError || scenarios.isError ? <ErrorState error={status.error ?? scenarios.error} onRetry={() => { status.refetch(); scenarios.refetch(); }} /> : (
        <>
          {/* ------------------------------------------------ 1. choose and inject */}
          <Step n={1} title="Choose an error to inject">
            {scenarios.isLoading ? <LoadingBlock rows={2} /> : !list.length ? <EmptyState title="No scenarios supported by the demo service" /> : (
              <>
                <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Error scenarios">
                  {list.map((s) => (
                    <button key={s.code} role="radio" aria-checked={scenario?.code === s.code} onClick={() => setSelected(s.code)} disabled={run.isPending}
                      className={cx("focus-ring rounded-lg border bg-surface p-4 text-left transition",
                        scenario?.code === s.code ? "border-accent ring-2 ring-accent/25" : "border-line hover:border-accent/40")}>
                      <span className="text-sm font-semibold">{NAME[s.code] ?? s.title}</span>
                      <span className="mt-1 block text-sm leading-relaxed text-ink-2">{PLAIN[s.code] ?? s.description}</span>
                    </button>
                  ))}
                </div>
                {scenario && <WhatWillChange code={scenario.code} />}
                <button onClick={() => scenario && run.mutate(scenario.code)} disabled={!scenario || !isolated || run.isPending || reset.isPending}
                  className="focus-ring inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-white hover:bg-accent/90 disabled:cursor-not-allowed disabled:opacity-50">
                  {run.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Syringe className="h-4 w-4" aria-hidden />}
                  {run.isPending ? "Injecting and checking…" : "Inject error"}
                </button>
              </>
            )}
          </Step>

          {/* ------------------------------------------------ results */}
          <div ref={resultsRef} className="scroll-mt-6 space-y-6">
            {run.isPending && <p className="flex items-center gap-2 text-sm text-ink-2" role="status"><Loader2 className="h-4 w-4 animate-spin text-accent" />Injecting the error and running the checks…</p>}
            {runFailed && <ErrorState error={run.error ?? new Error(detail?.demo_run.error_message ?? "The scenario failed; its changes were rolled back")} />}
            {ok && detail && (
              <>
                <Progress d={detail} />
                <Step n={2} title="Error found"><Detection d={detail} /></Step>
                <Step n={3} title="Original data vs injected data"><Compare d={detail} before={before} after={after} /></Step>
                <Step n={4} title="Evidence: why it happened"><Evidence d={detail} /></Step>
                <Step n={5} title="Advice and fix (with AI)">
                  <FixPanel d={detail} pending={fix.isPending} error={fix.isError ? fix.error : null} onFix={() => fix.mutate(detail.demo_run.demo_run_id)} />
                </Step>
                <TechnicalDetails d={detail} />
              </>
            )}
          </div>

          {/* ------------------------------------------------ history */}
          <History runs={runs.data ?? []} current={detail?.demo_run.demo_run_id} onOpen={(id) => open.mutate(id)}
            onReset={() => reset.mutate()} resetting={reset.isPending} resetDone={reset.isSuccess} resetError={reset.isError ? reset.error : null} busy={run.isPending} />
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- layout pieces

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-4 rounded-xl border border-line bg-surface p-5">
      <h2 className="flex items-center gap-2.5 text-base font-semibold">
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent/10 text-sm text-accent">{n}</span>{title}
      </h2>
      {children}
    </section>
  );
}

function Progress({ d }: { d: DemoRunDetail }) {
  const steps: [string, boolean][] = [
    ["Error injected", true],
    ["Error found", d.monitoring?.run.status === "FAIL"],
    ["Cause explained", !!d.investigation?.hypotheses.some((h) => h.result === "SUPPORTED")],
    ["Fixed and verified", d.fix?.verify_status === "PASS"],
  ];
  return (
    <ol className="flex flex-wrap items-center gap-2 text-sm" aria-label="Progress">
      {steps.map(([label, done], i) => (
        <li key={label} className="flex items-center gap-2">
          {i > 0 && <span className="h-px w-6 bg-line" aria-hidden />}
          <span className={cx("flex items-center gap-1.5 rounded-full px-3 py-1",
            done ? "bg-good/10 font-medium text-good" : "bg-line/40 text-ink-3")}>
            {done ? <Check className="h-4 w-4" aria-hidden /> : <span className="h-2 w-2 rounded-full bg-ink-3/50" aria-hidden />}
            {label}<span className="sr-only">{done ? " (done)" : " (not yet)"}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

const show = (v: unknown) => (v === true ? "Yes" : v === false ? "No" : v == null ? "—" : String(v));

function WhatWillChange({ code }: { code: DemoScenarioCode }) {
  const p = useQuery({ queryKey: ["demo-preview", code], queryFn: () => demoApi.preview(code), retry: 0 });
  if (p.isError || !p.data?.record) return null;
  const rec = p.data.record as Record<string, unknown>;
  const already = String(rec[p.data.field]) === String(p.data.new_value);
  return (
    <div className="rounded-lg bg-raised px-4 py-3 text-sm">
      <p className="text-ink-2">
        This will change <code className="text-ink">{p.data.field}</code> in <code className="text-ink">{p.data.table}</code> from{" "}
        <code className="text-ink">{show(rec[p.data.field])}</code> to <code className="font-semibold text-critical">{show(p.data.new_value)}</code>.
      </p>
      {already && <p className="mt-1 text-xs text-serious">This row already has the error from an earlier run. Use “Reset demo data” in History to start clean.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- 2. detection

function Detection({ d }: { d: DemoRunDetail }) {
  const m = d.monitoring;
  if (!m) return <p className="text-sm text-ink-2">No check result was returned.</p>;
  const found = m.run.status === "FAIL";
  return (
    <div className={cx("flex items-start gap-3 rounded-lg p-4", found ? "bg-good/10" : "bg-critical/10")}>
      {found ? <Check className="mt-0.5 h-6 w-6 shrink-0 text-good" aria-hidden /> : <X className="mt-0.5 h-6 w-6 shrink-0 text-critical" aria-hidden />}
      <div className="text-sm leading-relaxed">
        <p className="text-base font-semibold">{found ? "DataDoc caught the error." : "The error was not detected."}</p>
        <p className="text-ink-2">
          The check <code className="text-ink">{m.run.rule_name}</code>
          {m.rule ? <> (“{describeRule(m.rule)}”)</> : <> (payments must belong to an existing order)</>}{" "}
          {found ? <>failed with <strong className="text-ink">{fmtInt(m.run.violation_count)} problem row(s)</strong>.</> : <>still passed.</>}
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- 3. compare original vs injected

function Compare({ d, before, after }: { d: DemoRunDetail; before: Before | null; after: DemoStatus | null }) {
  const fd = (d.demo_run.fault_details ?? {}) as Record<string, unknown>;
  const code = d.demo_run.scenario_code;
  const field = FIELD[code];
  const rec = (before?.preview?.record ?? {}) as Record<string, unknown>;
  const fixRows = ((fd.fix as { rows?: { original?: unknown }[] } | undefined)?.rows) ?? [];
  const injected = code === "MISSING_CUSTOMER" ? fd.customer_id : code === "DUPLICATE_ORDER" ? fd.duplicate_id : fd.order_id;
  const original = before?.preview ? rec[field] : fd.original_id ?? fd.original_customer_id ?? fd.original_order_id ?? fixRows[0]?.original;
  const fixed = d.fix?.verify_status === "PASS";

  const rows: { label: string; orig: ReactNode; inj: ReactNode; fixedVal?: ReactNode }[] = [
    { label: `${field} in ${String(fd.table ?? "")}`, orig: <code>{show(original)}</code>, inj: <code className="font-semibold text-critical">{show(injected)}</code>,
      fixedVal: <code>{show(original)}</code> },
  ];
  if (before?.status && after) {
    const keys: [string, keyof DemoStatus][] = [["Duplicate order IDs", "duplicate_order_keys"], ["Orders with a missing customer", "fault_customer_rows"],
      ["Payments with no order", "fault_payment_rows"]];
    for (const [label, k] of keys) {
      if (before.status[k] !== after[k]) rows.push({ label, orig: fmtInt(before.status[k]), inj: <strong className="text-critical">{fmtInt(after[k])}</strong>, fixedVal: fmtInt(before.status[k]) });
    }
  }
  if (d.monitoring) {
    rows.push({ label: `Check ${d.monitoring.run.rule_name}`, orig: "PASS", inj: <span className="font-semibold text-critical">{d.monitoring.run.status}</span>,
      fixedVal: d.fix ? d.fix.verify_status : undefined });
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs text-ink-3">
            <th className="py-2 pr-4 font-medium">What</th><th className="py-2 pr-4 font-medium">Original data</th>
            <th className="py-2 pr-4 font-medium">After injection</th>{d.fix && <th className="py-2 font-medium">After fix</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-b border-line/60 last:border-0">
              <td className="py-2.5 pr-4 text-ink-2">{r.label}</td>
              <td className="break-all py-2.5 pr-4">{r.orig}</td>
              <td className="break-all py-2.5 pr-4 bg-critical/5">{r.inj}</td>
              {d.fix && <td className={cx("break-all py-2.5", fixed && "text-good")}>{r.fixedVal ?? "—"}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {!before?.preview && <p className="mt-2 text-xs text-ink-3">Opened from history: original values come from what was recorded when the error was injected.</p>}
    </div>
  );
}

// ---------------------------------------------------------------- 4. evidence

const VERDICT: Record<string, { label: string; icon: typeof Check; cls: string }> = {
  SUPPORTED: { label: "Confirmed", icon: Check, cls: "bg-good/10 text-good" },
  REFUTED: { label: "Ruled out", icon: X, cls: "bg-line/50 text-ink-2" },
  INCONCLUSIVE: { label: "Not sure", icon: CircleHelp, cls: "bg-serious/10 text-serious" },
};

function Evidence({ d }: { d: DemoRunDetail }) {
  const inv = d.investigation;
  if (!inv) return <p className="text-sm text-ink-2">No investigation was created.</p>;
  const source = inv.report?.source_table;
  const affected = inv.report?.downstream_impact.map((x) => x.dataset) ?? [];
  return (
    <div className="space-y-4 text-sm">
      <div>
        <p className="mb-2 text-ink-2">DataDoc tested each possible cause against the database:</p>
        <ul className="space-y-2">
          {inv.hypotheses.map((h) => {
            const v = VERDICT[h.result] ?? { label: h.result, icon: CircleHelp, cls: "bg-line/50 text-ink-2" };
            return (
              <li key={h.hypothesis_id} className="flex items-start gap-3">
                <span className={cx("inline-flex w-28 shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", v.cls)}>
                  <v.icon className="h-3.5 w-3.5" aria-hidden />{v.label}
                </span>
                <span className="leading-relaxed">{h.hypothesis_description}</span>
              </li>
            );
          })}
        </ul>
      </div>
      {source && (
        <div>
          <p className="mb-2 text-ink-2">Where the error is, and what it could affect:</p>
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Data flow">
            <code className="rounded-md border border-critical/40 bg-critical/10 px-2 py-0.5 text-xs">{source}</code>
            {affected.map((ds) => (
              <span key={ds} className="flex items-center gap-1.5">
                <ArrowRight className="h-4 w-4 text-ink-3" aria-label="flows into" />
                <code className="rounded-md border border-line bg-raised px-2 py-0.5 text-xs">{ds}</code>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- 5. advice and fix

function fixPlan(d: DemoRunDetail): { change: ReactNode; ready: boolean } {
  const fd = (d.demo_run.fault_details ?? {}) as Record<string, unknown>;
  const ready = !!fd.fix;
  switch (d.demo_run.scenario_code) {
    case "DUPLICATE_ORDER":
      return { ready, change: <>Change the copied row’s <code>order_id</code> in <code>raw.orders</code> from <code>{String(fd.duplicate_id)}</code> back to <code>{String(fd.original_id)}</code>.</> };
    case "MISSING_CUSTOMER":
      return { ready, change: <>Give order <code>{String(fd.order_id)}</code> its real customer back: <code>{String(fd.original_customer_id ?? "its original value")}</code>.</> };
    case "ORPHAN_PAYMENT":
      return { ready, change: <>Point the payment back to its real order: <code>{String(fd.original_order_id ?? "its original value")}</code>.</> };
    default:
      return { ready: false, change: "Not supported for this scenario." };
  }
}

function FixPanel({ d, pending, error, onFix }: { d: DemoRunDetail; pending: boolean; error: unknown; onFix: () => void }) {
  const plan = fixPlan(d);
  const f = d.fix;
  const failedRun = d.monitoring?.run;
  return (
    <div className="space-y-4 text-sm">
      {/* DataDoc's own, tested fix */}
      <div className="space-y-3 rounded-lg bg-raised p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">Suggested fix</p>
        <p className="leading-relaxed">{plan.change}</p>
        <p className="text-xs text-ink-3">The error is in the source data, so it is fixed at the source, not in the reports.</p>
        {!f ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" onClick={onFix} disabled={pending || !plan.ready}>
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wrench className="h-3.5 w-3.5" />}{pending ? "Fixing and re-checking…" : "Apply fix and re-check"}
            </Button>
            {!plan.ready && <span className="text-xs text-ink-3">This run has no recorded original values. Reset and run it again.</span>}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="flex items-center gap-1.5">Before fix: {failedRun ? <><StatusBadge status={failedRun.status} /> {fmtInt(failedRun.violation_count)} problem row(s)</> : "—"}</span>
              <ArrowRight className="h-4 w-4 text-ink-3" aria-hidden />
              <span className="flex items-center gap-1.5">After fix: <StatusBadge status={f.verify_status} /> {fmtInt(f.verify_violations)} problem row(s)</span>
            </div>
            {f.verify_status === "PASS"
              ? <p className="flex items-center gap-2 rounded-lg bg-good/10 p-3 font-semibold text-good"><ShieldCheck className="h-5 w-5" />Fault fixed and verified by PostgreSQL. The same check now passes.</p>
              : <p className="rounded-lg bg-critical/10 p-3 font-semibold text-critical">The re-check still fails, so the error is not fully fixed.</p>}
          </div>
        )}
        {error ? <ErrorState error={error} /> : null}
      </div>

      {/* AI advice, connected to this run's evidence (and to the fix result once applied) */}
      <div className="space-y-3 rounded-lg border border-accent/30 p-4" aria-label="AI advice">
        <div>
          <p className="flex items-center gap-2 font-semibold"><Bot className="h-5 w-5 text-accent" aria-hidden />AI advice</p>
          <p className="mt-1 text-xs text-ink-2">
            The AI reads this run’s evidence{f ? " and the fix result" : ""}, explains it in simple words, and writes SQL to check and fix it.
            DataDoc never runs the AI’s SQL; the button above uses DataDoc’s own tested fix.
          </p>
        </div>
        <InlineAI key={`${d.demo_run.demo_run_id}-${f ? "fixed" : "open"}`} buttonLabel={f ? "Ask AI to confirm the fix" : "Ask AI how to fix this"}
          explain={(q) => demoApi.explain(d.demo_run.demo_run_id, q)} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- technical details (collapsed)

function TechnicalDetails({ d }: { d: DemoRunDetail }) {
  const m = d.monitoring, inv = d.investigation;
  const cond = m?.rule ? ruleCondition(m.rule, ...(m.run.source_table.split(".") as [string, string])) : null;
  const fns = inv ? INVESTIGATION_FUNCTIONS[inv.case.investigation_type] : undefined;
  return (
    <details className="group rounded-xl border border-line bg-surface px-5 py-3">
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink">
        <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden />
        Technical details (SQL, raw evidence, IDs)
      </summary>
      <div className="mt-4 space-y-4 text-xs text-ink-2">
        <p>Demo run #{d.demo_run.demo_run_id}{m && <> · monitoring run #{m.run.run_id}</>}{inv && <> · investigation case #{inv.case.case_id} ({inv.case.root_cause_category ?? "—"})</>}</p>
        {cond ? <CodeBlock label={`Check condition on ${m!.run.source_table}`} code={cond} />
          : m && <p>No contract rule covers raw.order_payments, so a FAIL run is recorded with the orphan count from monitoring.diagnose_payment_integrity().</p>}
        {fns && <p>Investigation: <code>{fns.entry}</code> → <code>{fns.diagnostic}</code></p>}
        {inv?.evidence.map((e) => <div key={e.evidence_id}><p className="mb-1">Evidence #{e.evidence_id}</p><JsonBlock value={e.evidence_data} /></div>)}
        <div className="flex flex-wrap gap-3">
          {inv && <Link to={`/investigations?demo_run=${d.demo_run.demo_run_id}`} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">View Investigation #{inv.case.case_id}<ArrowRight className="h-3 w-3" /></Link>}
          <Link to={`/?demo_run=${d.demo_run.demo_run_id}`} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">View Monitoring Result<ArrowRight className="h-3 w-3" /></Link>
        </div>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------- history and reset

function History({ runs, current, onOpen, onReset, resetting, resetDone, resetError, busy }: {
  runs: { demo_run_id: number; scenario_code: string; status: string; started_at: string }[];
  current?: number; onOpen: (id: number) => void; onReset: () => void;
  resetting: boolean; resetDone: boolean; resetError: unknown; busy: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  useEffect(() => { if (resetDone) setConfirm(false); }, [resetDone]);
  return (
    <section aria-label="History" className="space-y-3 rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex-1 text-base font-semibold">History</h2>
        {confirm ? (
          <span className="flex items-center gap-2 text-xs">
            <span className="text-ink-2">Remove every injected error and demo result?</span>
            <Button variant="primary" disabled={resetting} onClick={onReset}>{resetting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}Confirm reset</Button>
            <Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
          </span>
        ) : <Button onClick={() => setConfirm(true)} disabled={busy}><RotateCcw className="h-3.5 w-3.5" />Reset demo data</Button>}
      </div>
      {resetDone && <p className="text-xs text-good">Demo data reset to the clean baseline.</p>}
      {resetError ? <ErrorState error={resetError} /> : null}
      {runs.length ? (
        <Table head={["Run", "Error injected", "Result", "When", ""]} caption="Previous demo runs">
          {runs.map((r) => (
            <tr key={r.demo_run_id} className={current === r.demo_run_id ? "bg-accent/5" : undefined}>
              <Td mono>#{r.demo_run_id}</Td><Td>{NAME[r.scenario_code] ?? r.scenario_code}</Td><Td><StatusBadge status={r.status} /></Td>
              <Td className="text-ink-2">{fmtDateTime(r.started_at)}</Td>
              <Td><Button variant="ghost" onClick={() => onOpen(r.demo_run_id)}>Open</Button></Td>
            </tr>
          ))}
        </Table>
      ) : <p className="text-sm text-ink-3">No demo runs yet. Inject an error above to start.</p>}
    </section>
  );
}
