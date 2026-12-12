import { useQuery } from "@tanstack/react-query";
import { ArrowRight, FlaskConical, X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { demoApi } from "../lib/demoApi";
import { fmtDateTime, fmtInt } from "../lib/format";
import { BASIC_CHECKS, PAYMENT_DIAGNOSTIC, RULE_TYPES, describeRule, ruleCondition, ruleTitle } from "../lib/knowledge";
import type { AuditRow, ImpactRow, Rule, Run, Violation } from "../lib/types";
import { AskAI } from "./AskAI";
import { CodeBlock, DbLogic, ErrorState, LoadingBlock, Notice, StatusBadge, Table, Td, cx } from "./ui";

export type CheckTarget =
  | { kind: "run"; runId: number }
  | { kind: "rule"; rule: Rule; dataset: string }
  | { kind: "demo"; demoRunId: number }
  | { kind: "diagnostic" };

/** Side drawer with the details of one check. All values come from the API. */
export function CheckDrawer({ target, onClose, onSelectRun, caseByRun }: {
  target: CheckTarget; onClose: () => void; onSelectRun: (id: number) => void; caseByRun: Map<number, number>;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Check details">
      <button className="absolute inset-0 bg-black/25" aria-label="Close" tabIndex={-1} onClick={onClose} />
      <div className="relative flex h-full w-full max-w-2xl flex-col border-l border-line bg-surface shadow-xl">
        <div className="flex justify-end px-3 pt-3"><button ref={ref} onClick={onClose} className="focus-ring rounded p-1 hover:bg-line/50" aria-label="Close details"><X className="h-4 w-4" /></button></div>
        <div className="flex-1 overflow-y-auto px-6 pb-8">
          {target.kind === "run" && <RunCheck runId={target.runId} onSelectRun={onSelectRun} caseByRun={caseByRun} />}
          {target.kind === "rule" && <NotRun rule={target.rule} dataset={target.dataset} />}
          {target.kind === "demo" && <DemoCheck demoRunId={target.demoRunId} />}
          {target.kind === "diagnostic" && <PaymentDiagnostic />}
        </div>
      </div>
    </div>
  );
}

function Q({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-4">
      <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-ink-3">{n}. {title}</h3>
      <div className="space-y-2 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

function Fact({ k, v }: { k: string; v: ReactNode }) {
  return <div className="min-w-0"><dt className="text-[11px] text-ink-3">{k}</dt><dd className="mt-0.5 break-words">{v}</dd></div>;
}

/** The five questions for a rule run, from either database. */
export function RunAnswers({ run, rule, violations, violationTotal, recordsMissing, audit, impact }: {
  run: Run; rule: Rule | null; violations: Violation[]; violationTotal: number; recordsMissing: boolean; audit: AuditRow[]; impact: ImpactRow[];
}) {
  const basic = BASIC_CHECKS[run.rule_name];
  const [schema, table] = run.source_table.split(".");
  const cond = rule ? ruleCondition(rule, schema, table) : null;
  return (
    <div className="space-y-4">
      <Q n={1} title="What is being checked?">
        <p>{rule ? `${describeRule(rule)}.` : basic?.what ?? "No rule definition is linked to this check."}</p>
      </Q>
      <Q n={2} title="How does PostgreSQL check it?">
        <p>{rule
          ? <><strong>{RULE_TYPES[rule.rule_type]?.label}</strong> contract rule ({RULE_TYPES[rule.rule_type]?.concept.toLowerCase()}), evaluated by <code>monitoring.evaluate_contract_rule({rule.rule_id})</code>.</>
          : basic ? <><code>{basic.fn}</code>{run.rule_name !== "payment_integrity_test" && <>, called by <code>CALL monitoring.run_basic_checks()</code></>}.</> : "Not recorded."}</p>
        <DbLogic title="View SQL Logic">
          {cond ? <CodeBlock label={`A row of ${run.source_table} violates the rule WHERE (10_data_quality_engine.sql)`} code={cond} /> : <p>{basic?.what ?? "No SQL definition linked."}</p>}
          {rule && <CodeBlock label="Stored rule (monitoring.contract_rules)" code={JSON.stringify({ rule_type: rule.rule_type, column_name: rule.column_name, rule_parameters: rule.rule_parameters, severity: rule.severity }, null, 2)} />}
          <p>Every run is stored in monitoring.rule_runs; matching rows go to monitoring.rule_violations.</p>
        </DbLogic>
      </Q>
      <Q n={3} title="What was the result?">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Fact k="Run ID" v={<code>#{run.run_id}</code>} />
          <Fact k="Executed" v={fmtDateTime(run.started_at)} />
          <Fact k="Status" v={<StatusBadge status={run.status} />} />
          <Fact k="Violations" v={<strong className={cx(run.violation_count > 0 && "text-critical")}>{fmtInt(run.violation_count)}</strong>} />
        </dl>
        {run.error_message && <Notice tone="warning" title="Error message">{run.error_message}</Notice>}
        {audit.length > 0 && <p className="text-xs text-ink-3">Status history (trigger trg_audit_rule_run_status): {audit.map((a) => `${a.old_status ?? "∅"} → ${a.new_status}`).join(", ")}</p>}
      </Q>
      <Q n={4} title="Which records failed?">
        {run.violation_count === 0 ? <p className="text-ink-2">None. Every row satisfied the check.</p>
          : recordsMissing ? <Notice tone="warning">{fmtInt(run.violation_count)} violation(s) were counted, but no rows were stored in monitoring.rule_violations, so the record identifiers are not available.</Notice>
          : <p><code className="text-xs">{violations.slice(0, 10).map((v) => v.record_key).join(", ")}</code>{violationTotal > 10 && <span className="text-ink-3"> … {fmtInt(violationTotal)} total</span>}</p>}
        <DbLogic title={`View Violation Records (${fmtInt(violationTotal)} stored)`}>
          {!violations.length ? <p>No rows in monitoring.rule_violations for this run.</p> : (
            <Table head={["Record key", "Type", "Details"]} caption="Violations">
              {violations.slice(0, 50).map((v) => <tr key={v.violation_id}><Td mono>{v.record_key}</Td><Td>{v.violation_type}</Td><Td className="font-mono text-[10px]">{v.violation_details ? JSON.stringify(v.violation_details) : "—"}</Td></tr>)}
            </Table>
          )}
        </DbLogic>
      </Q>
      <Q n={5} title="Why does it matter?">
        <p className="text-ink-2">{(rule && RULE_TYPES[rule.rule_type]?.why) ?? basic?.why ?? "—"}</p>
        {run.status === "FAIL" && impact.length > 0 && <p className="text-xs text-ink-3">Downstream datasets that could be affected (get_rule_run_impact): <code>{impact.map((i) => i.affected_dataset).join(", ")}</code></p>}
      </Q>
    </div>
  );
}

function RunCheck({ runId, onSelectRun, caseByRun }: { runId: number; onSelectRun: (id: number) => void; caseByRun: Map<number, number> }) {
  const q = useQuery({ queryKey: ["run", runId], queryFn: () => api.run(runId) });
  const history = useQuery({ queryKey: ["runs", { rule_name: q.data?.run.rule_name }], queryFn: () => api.runs({ rule_name: q.data!.run.rule_name, limit: 50 }), enabled: !!q.data });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <LoadingBlock rows={6} />;
  const d = q.data;
  const caseId = caseByRun.get(runId);
  return (
    <div className="space-y-4">
      <header>
        <h2 className="text-lg font-semibold">{d.rule ? ruleTitle(d.rule) : BASIC_CHECKS[d.run.rule_name]?.title ?? d.run.rule_name}</h2>
        <p className="font-mono text-xs text-ink-2">{d.run.rule_name}</p>
        <p className="text-xs text-ink-3">{d.run.source_table} · {d.run.contract_name ? `contract ${d.run.contract_name}, rule #${d.rule?.rule_id}` : "Module 09 check"}</p>
      </header>
      <RunAnswers run={d.run} rule={d.rule} violations={d.violations.items} violationTotal={d.violations.total} recordsMissing={d.violation_records_missing} audit={d.audit} impact={d.impact} />
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
        {caseId ? (
          <Link to={`/investigations?item=case:${caseId}`} className="focus-ring inline-flex items-center gap-1 rounded-md border border-line px-3 py-1.5 text-xs font-medium hover:bg-line/30">Open Related Investigation #{caseId}<ArrowRight className="h-3 w-3" /></Link>
        ) : d.run.status === "FAIL" ? <span className="text-xs text-ink-3">No related investigation case is recorded for this run.</span> : null}
        {d.run.status === "FAIL" && <AskAI variant="secondary" label="Explain with AI" title={`Run #${runId}`} explain={(question, h) => api.aiExplain({ context_type: "run", context_id: String(runId), question, history: h })} />}
      </div>
      <DbLogic title={`View Monitoring History${history.data ? ` (${history.data.total} runs)` : ""}`}>
        {!history.data ? <LoadingBlock rows={2} /> : (
          <Table head={["Run", "Status", "Violations", "Executed"]} caption="Monitoring history">
            {history.data.items.map((r) => (
              <tr key={r.run_id} className={cx("cursor-pointer", r.run_id === runId ? "bg-accent/5" : "hover:bg-line/20")} onClick={() => onSelectRun(r.run_id)}>
                <Td><button className="focus-ring font-mono text-[11px] text-accent" onClick={(e) => { e.stopPropagation(); onSelectRun(r.run_id); }}>#{r.run_id}</button></Td>
                <Td><StatusBadge status={r.status} /></Td><Td className="num">{fmtInt(r.violation_count)}</Td><Td className="text-ink-2">{fmtDateTime(r.started_at)}</Td>
              </tr>
            ))}
          </Table>
        )}
      </DbLogic>
    </div>
  );
}

function NotRun({ rule, dataset }: { rule: Rule; dataset: string }) {
  const [schema, table] = dataset.split(".");
  const cond = ruleCondition(rule, schema, table);
  return (
    <div className="space-y-4">
      <header><h2 className="font-mono text-base font-semibold">{rule.rule_name}</h2><p className="text-xs text-ink-3">{dataset}</p></header>
      <Q n={1} title="What is being checked?"><p>{describeRule(rule)}.</p></Q>
      <Q n={2} title="How does PostgreSQL check it?"><p>{RULE_TYPES[rule.rule_type]?.label} rule, evaluated by <code>monitoring.evaluate_contract_rule({rule.rule_id})</code>.</p>
        {cond && <DbLogic title="View SQL Logic"><CodeBlock code={cond} /></DbLogic>}</Q>
      <Q n={3} title="What was the result?"><p><StatusBadge status="NOT_RUN" /> No run of this rule is recorded in monitoring.rule_runs.</p></Q>
    </div>
  );
}

function DemoCheck({ demoRunId }: { demoRunId: number }) {
  const q = useQuery({ queryKey: ["demo-run", demoRunId], queryFn: () => demoApi.run(demoRunId), retry: 0 });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <LoadingBlock rows={6} />;
  const m = q.data.monitoring;
  return (
    <div className="space-y-4">
      <header>
        <p className="mb-2 inline-flex items-center gap-1 rounded border border-warning/60 bg-warning/15 px-1.5 py-0.5 text-[11px] font-semibold"><FlaskConical className="h-3 w-3" />DEMO DATA · datadoc_demo · demo run #{demoRunId}</p>
        <h2 className="font-mono text-base font-semibold">{m?.run.rule_name ?? "—"}</h2>
      </header>
      {m ? <RunAnswers run={m.run} rule={m.rule} violations={m.violations} violationTotal={m.violations.length} recordsMissing={m.run.violation_count > 0 && !m.violations.length} audit={m.audit} impact={m.impact} />
        : <p>No rule execution is recorded for this demo run.</p>}
      <div className="flex gap-2 border-t border-line pt-4">
        {q.data.investigation && <Link to={`/investigations?demo_run=${demoRunId}`} className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">View Investigation #{q.data.investigation.case.case_id}<ArrowRight className="h-3 w-3" /></Link>}
        <Link to={`/demo-lab?run=${demoRunId}`} className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">Back to Demo Lab<ArrowRight className="h-3 w-3" /></Link>
      </div>
    </div>
  );
}

function PaymentDiagnostic() {
  return (
    <div className="space-y-4">
      <header><h2 className="text-lg font-semibold">Payment Integrity</h2><p className="font-mono text-xs text-ink-2">{PAYMENT_DIAGNOSTIC.fn}</p><p className="text-xs text-ink-3">raw.order_payments · diagnostic function</p></header>
      <Q n={1} title="What is being checked?"><p>{PAYMENT_DIAGNOSTIC.what}</p></Q>
      <Q n={2} title="How does PostgreSQL check it?">
        <p>A STABLE SQL function in 13_root_cause_tests.sql. It is not a contract rule and is not run by run_contract_checks or run_basic_checks; the root-cause engine calls it during PAYMENT_INTEGRITY investigations.</p>
        <DbLogic title="View SQL Logic"><CodeBlock label="Excerpt from monitoring.diagnose_payment_integrity() (13_root_cause_tests.sql)" code={PAYMENT_DIAGNOSTIC.sql} /></DbLogic>
      </Q>
      <Q n={3} title="What was the result?"><p><StatusBadge status="NOT_RUN" /> No payment integrity run is recorded in monitoring.rule_runs of this database.</p>
        <p className="text-xs text-ink-3">Demo Lab's Orphan Payment scenario runs it on the isolated demo copy and records the result there.</p></Q>
      <Q n={4} title="Which records failed?"><p className="text-ink-2">None recorded.</p></Q>
      <Q n={5} title="Why does it matter?"><p className="text-ink-2">{PAYMENT_DIAGNOSTIC.why}</p></Q>
      <Link to="/demo-lab" className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">Run it in Demo Lab <ArrowRight className="h-3 w-3" /></Link>
    </div>
  );
}
