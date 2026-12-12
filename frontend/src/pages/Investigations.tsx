import { useQuery } from "@tanstack/react-query";
import { ArrowRight, ChevronRight, Download, FileJson, FlaskConical, Search } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AskAI } from "../components/AskAI";
import {
  Button, CodeBlock, DbLogic, EmptyState, ErrorState, JsonBlock, JsonTable, LoadingBlock, Notice, StatusBadge, Table, Td, cx,
} from "../components/ui";
import { api, downloadReport } from "../lib/api";
import { useAIStore } from "../lib/aiStore";
import { demoApi } from "../lib/demoApi";
import { fmtDateTime, fmtInt } from "../lib/format";
import {
  BASIC_CHECKS, DOWNSTREAM_SQL, INVESTIGATION_FUNCTIONS, INVESTIGATION_TYPES, RULE_TYPES, describeRule, ruleCondition,
} from "../lib/knowledge";
import type { AIResponse, CaseDetail, ChatTurn, Rule, Run } from "../lib/types";

interface Issue { key: string; type: "Failed check" | "Investigation case"; subject: string; date: string; status: string; caseId: number | null }

export function InvestigationsPage() {
  const [params, setParams] = useSearchParams();
  const failed = useQuery({ queryKey: ["runs", { status: "FAIL" }], queryFn: () => api.runs({ status: "FAIL", limit: 100 }) });
  const cases = useQuery({ queryKey: ["cases"], queryFn: api.investigations });
  const detailRef = useRef<HTMLDivElement>(null);
  // Only data quality investigations are shown; statistical metric cases are out of scope.
  const ruleCases = (cases.data ?? []).filter((c) => c.investigation_type !== "METRIC_ANOMALY");

  const issues: Issue[] = [
    ...(failed.data?.items ?? []).map((r) => ({ key: `run:${r.run_id}`, type: "Failed check" as const, subject: `${r.rule_name} · ${r.source_table}`, date: r.started_at, status: r.status,
      caseId: ruleCases.find((c) => c.run_id === r.run_id)?.case_id ?? null })),
  ];
  for (const c of ruleCases) {
    if (!issues.some((i) => i.caseId === c.case_id)) {
      issues.push({ key: `case:${c.case_id}`, type: "Investigation case", subject: `${INVESTIGATION_TYPES[c.investigation_type]?.label ?? c.investigation_type} · ${c.source_table}`,
        date: c.created_at, status: (c.supported_count ?? 0) > 0 ? "SUPPORTED" : "INCONCLUSIVE", caseId: c.case_id });
    }
  }
  issues.sort((a, b) => b.date.localeCompare(a.date));

  const demoRun = Number(params.get("demo_run")) || null;
  const legacy = params.get("case") ? `case:${params.get("case")}` : params.get("issue");
  const selected = params.get("item") ?? (demoRun ? `demo:${demoRun}` : legacy) ?? issues[0]?.key ?? null;
  const select = (key: string) => {
    setParams({ item: key }, { replace: true });
    setTimeout(() => detailRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" }), 50);
  };
  const [type, setType] = useState<string>("");
  const [q, setQ] = useState("");
  const shown = useMemo(() => issues.filter((i) => (!type || i.type === type) && (!q || `${i.subject} ${i.caseId ?? ""}`.toLowerCase().includes(q.toLowerCase()))), [issues, type, q]);

  const loading = failed.isLoading || cases.isLoading;
  const error = failed.error ?? cases.error;

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-xl font-semibold tracking-tight">Investigations</h1>
        <p className="mt-1 text-sm text-ink-2">Why an issue may have happened, and the evidence PostgreSQL recorded about it.</p>
      </header>
      {error ? <ErrorState error={error} onRetry={() => { failed.refetch(); cases.refetch(); }} /> : loading ? <LoadingBlock rows={4} /> : !issues.length ? (
        <EmptyState title="No issues recorded" message="No failed checks or investigations are stored. Run a scenario in Demo Lab to create one." />
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-[400px_minmax(0,1fr)]">
          <section aria-label="Issues and cases" className="rounded-lg border border-line bg-surface xl:sticky xl:top-6">
            <div className="flex flex-wrap gap-2 border-b border-line p-3">
              <label className="flex min-w-0 flex-1 items-center gap-2 rounded-md border border-line px-2">
                <Search className="h-3.5 w-3.5 text-ink-3" aria-hidden /><span className="sr-only">Search</span>
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="h-8 min-w-0 flex-1 bg-transparent text-xs outline-none" />
              </label>
              <label className="sr-only" htmlFor="issue-type">Type</label>
              <select id="issue-type" value={type} onChange={(e) => setType(e.target.value)} className="focus-ring h-8 rounded-md border border-line bg-raised px-2 text-xs">
                <option value="">All types</option><option>Investigation case</option><option>Failed check</option>
              </select>
            </div>
            {demoRun && (
              <button onClick={() => select(`demo:${demoRun}`)} className={cx("flex w-full items-center gap-2 border-b border-line px-3 py-2 text-left text-xs", selected === `demo:${demoRun}` ? "bg-accent/5" : "hover:bg-line/20")}>
                <FlaskConical className="h-3.5 w-3.5 text-serious" aria-hidden /><span className="font-medium">Demo run #{demoRun}</span><span className="text-ink-3">isolated datadoc_demo</span>
              </button>
            )}
            <ul className="max-h-[70vh] divide-y divide-line overflow-y-auto" aria-label="Issue list">
              {shown.map((i) => (
                <li key={i.key}>
                  <button onClick={() => select(i.key)} aria-current={selected === i.key}
                    className={cx("focus-ring w-full px-3 py-2.5 text-left transition", selected === i.key ? "bg-accent/5" : "hover:bg-line/20")}>
                    <div className="flex items-center gap-2">
                      <span className={cx("min-w-0 flex-1 truncate font-mono text-xs font-medium", selected === i.key && "text-accent")}>{i.subject}</span>
                      <StatusBadge status={i.status} />
                    </div>
                    <div className="mt-1 flex gap-2 text-[11px] text-ink-3">
                      <span>{i.type}{i.caseId ? ` · case #${i.caseId}` : ""}</span><span className="ml-auto">{fmtDateTime(i.date)}</span>
                    </div>
                  </button>
                </li>
              ))}
              {!shown.length && <li className="p-4 text-xs text-ink-3">No items match.</li>}
            </ul>
          </section>
          <div ref={detailRef} className="min-w-0 scroll-mt-6">
            {selected && <Details itemKey={selected} issue={issues.find((i) => i.key === selected)} />}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- details

function Details({ itemKey, issue }: { itemKey: string; issue?: Issue }) {
  const [kind, raw] = itemKey.split(":");
  const id = Number(raw);
  if (kind === "demo") return <DemoDetails demoRunId={id} />;
  if (kind === "run") return <RunIssue runId={id} caseId={issue?.caseId ?? null} />;
  if (kind === "case") return <CaseIssue caseId={id} />;
  return <EmptyState title="Item not available" message="Select a case or failed check from the list." />;
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line pt-5 first:border-0 first:pt-0">
      <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent text-[10px] text-white">{n}</span>{title}</h3>
      <div className="space-y-3 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

function Fact({ k, v }: { k: string; v: ReactNode }) {
  return <div className="min-w-0"><dt className="text-[11px] text-ink-3">{k}</dt><dd className="mt-0.5 break-words text-sm">{v}</dd></div>;
}

function Story({ title, badge, problem, detection, caseDetail, impact, explain, onResult, actions, monitorHref }: {
  title: ReactNode; badge?: ReactNode; problem: ReactNode; detection: ReactNode; caseDetail: CaseDetail | null | "loading"; monitorHref?: string;
  impact: { source: string; items: { dataset: string; depth: number }[] } | null; actions?: ReactNode;
  explain: (q: string | undefined, h: ChatTurn[]) => Promise<AIResponse>; onResult?: (r: AIResponse) => void;
}) {
  return (
    <article className="rounded-lg border border-line bg-surface p-5">
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold">{title}</h2>{badge}
        <div className="ml-auto flex flex-wrap gap-2">{actions}</div>
      </div>
      <div className="space-y-5">
        <Step n={1} title="Problem detected">{problem}
          {monitorHref && <Link to={monitorHref} className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">View monitoring result in Overview <ArrowRight className="h-3 w-3" /></Link>}
        </Step>
        <Step n={2} title="SQL detection logic">{detection}</Step>
        <Step n={3} title="Root-cause investigation">
          {caseDetail === "loading" ? <LoadingBlock rows={3} /> : caseDetail ? <Findings d={caseDetail} /> : <p className="text-ink-3">No investigation case has been recorded for this issue.</p>}
        </Step>
        <Step n={4} title="Downstream impact">{impact ? <ImpactChain {...impact} /> : <p className="text-ink-3">No lineage impact recorded.</p>}
          <Link to="/?tab=lineage" className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline">View lineage graph in Overview <ArrowRight className="h-3 w-3" /></Link>
        </Step>
        <Step n={5} title="AI Data Doctor">
          <p className="text-xs text-ink-3">Separate from the PostgreSQL findings above. The AI reads stored evidence only and cannot run SQL.</p>
          <div><AskAI label="Explain Investigation with AI" title={typeof title === "string" ? title : "Investigation"} explain={explain} onResult={onResult} /></div>
        </Step>
      </div>
    </article>
  );
}

function RuleDetection({ run, rule }: { run: Run; rule: Rule | null }) {
  const basic = BASIC_CHECKS[run.rule_name];
  const [schema, table] = run.source_table.split(".");
  const cond = rule ? ruleCondition(rule, schema, table) : null;
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fact k="Rule" v={<code>{run.rule_name}</code>} />
        <Fact k="Database concept" v={rule ? RULE_TYPES[rule.rule_type]?.concept : basic ? "Module 09 check" : "Recorded test run"} />
        <Fact k="Function" v={<code className="text-xs">{rule ? `evaluate_contract_rule(${rule.rule_id})` : basic?.fn ?? "—"}</code>} />
        <Fact k="Output" v={<span className="flex items-center gap-1.5"><StatusBadge status={run.status} />{fmtInt(run.violation_count)} violation(s)</span>} />
      </dl>
      {rule && <p className="text-ink-2">{describeRule(rule)}.</p>}
      <DbLogic title="View SQL Logic">
        {cond ? <CodeBlock label={`Condition on ${run.source_table} (10_data_quality_engine.sql)`} code={cond} /> : <p>{basic?.what ?? "No rule definition is linked to this run."}</p>}
        <p>Recorded in monitoring.rule_runs #{run.run_id} at {fmtDateTime(run.started_at)}.</p>
      </DbLogic>
    </>
  );
}

function Findings({ d }: { d: CaseDetail }) {
  const fns = INVESTIGATION_FUNCTIONS[d.case.investigation_type];
  const supported = d.hypotheses.filter((h) => h.result === "SUPPORTED");
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Fact k="Case ID" v={`#${d.case.case_id}`} />
        <Fact k="Investigation type" v={INVESTIGATION_TYPES[d.case.investigation_type]?.label ?? d.case.investigation_type} />
        <Fact k="Root-cause category" v={<code className="text-xs">{d.case.root_cause_category ?? "—"}</code>} />
        <Fact k="Diagnostic function" v={<code className="text-xs">{fns?.diagnostic ?? "—"}</code>} />
      </dl>
      {d.case.summary && <p className="text-ink-2">{d.case.summary}</p>}
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span><strong className="text-good">{supported.length}</strong> supported by evidence</span>
        <span><strong className="text-serious">{d.hypotheses.filter((h) => h.result === "INCONCLUSIVE" || h.result === "NOT_TESTED").length}</strong> unresolved</span>
        <span><strong className="text-ink-2">{d.hypotheses.filter((h) => h.result === "REJECTED" || h.result === "REFUTED").length}</strong> refuted</span>
      </p>
      {!d.hypotheses.length ? <p className="text-ink-3">No hypotheses recorded.</p> : (
        <Table head={["Hypothesis", "Description", "Result"]} caption="Hypotheses">
          {d.hypotheses.map((h) => <tr key={h.hypothesis_id}><Td mono>{h.hypothesis_code}</Td><Td>{h.hypothesis_description}</Td><Td><StatusBadge status={h.result} /></Td></tr>)}
        </Table>
      )}
      {supported.length === 0 && d.hypotheses.length > 0 && <Notice tone="warning" title="No root cause established">No hypothesis is SUPPORTED by the stored evidence.</Notice>}
      {d.evidence.length > 0 && (
        <div>
          <p className="mb-2 text-xs font-medium text-ink-3">Recorded evidence (monitoring.investigation_evidence)</p>
          <div className="grid gap-3 lg:grid-cols-2">
            {d.evidence.map((e) => (
              <div key={e.evidence_id} className="min-w-0">
                <p className="mb-1 text-[11px] text-ink-3">{d.hypotheses.find((h) => h.hypothesis_id === e.hypothesis_id)?.hypothesis_code ?? "Case"} · evidence #{e.evidence_id}{e.record_key ? ` · record ${e.record_key}` : ""}</p>
                <JsonTable value={e.evidence_data} />
              </div>
            ))}
          </div>
        </div>
      )}
      <DbLogic title="View raw JSONB evidence">
        {fns && <p><span className="font-mono text-ink">{fns.entry}</span> → <span className="font-mono text-ink">{fns.diagnostic}</span> → record_investigation_finding()</p>}
        {d.evidence.map((e) => <div key={e.evidence_id}><p className="mb-1 text-[11px]">evidence #{e.evidence_id}</p><JsonBlock value={e.evidence_data} /></div>)}
      </DbLogic>
    </>
  );
}

/** Downstream datasets grouped by dependency depth, as a small left-to-right chain. */
function ImpactChain({ source, items }: { source: string; items: { dataset: string; depth: number }[] }) {
  if (!items.length) return <p className="text-ink-3">No downstream datasets are recorded for {source}.</p>;
  const depths = [...new Set(items.map((i) => i.depth))].sort((a, b) => a - b);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2" aria-label="Downstream impact">
        <span className="rounded-md border border-critical/40 bg-critical/5 px-2 py-1 font-mono text-xs">{source}</span>
        {depths.map((dep) => (
          <span key={dep} className="flex items-center gap-2">
            <ChevronRight className="h-4 w-4 text-ink-3" aria-hidden />
            <span className="flex flex-col gap-1">{items.filter((i) => i.depth === dep).map((i) => <span key={i.dataset} className="rounded-md border border-line px-2 py-1 font-mono text-xs">{i.dataset}</span>)}</span>
          </span>
        ))}
      </div>
      <p className="text-xs text-ink-3">Potential impact from stored lineage (get_downstream_impact); no measured effect is implied.</p>
      <DbLogic title="View SQL Logic"><CodeBlock label="get_downstream_impact (11_data_linage.sql)" code={DOWNSTREAM_SQL} /></DbLogic>
    </>
  );
}

// ---------------------------------------------------------------- issue variants

function useCase(caseId: number | null) {
  return useQuery({ queryKey: ["case", caseId], queryFn: () => api.investigation(caseId!), enabled: !!caseId });
}

function Downloads({ caseId }: { caseId: number }) {
  const store = useAIStore();
  const ai = store.forContext("investigation", String(caseId))[0] ?? null;
  const [err, setErr] = useState<string | null>(null);
  const dl = (fmt: "json" | "pdf", withAI = false) => { setErr(null); downloadReport(caseId, fmt, withAI ? ai : null).catch((e: Error) => setErr(e.message)); };
  return (
    <>
      <Button variant="ghost" onClick={() => dl("json")}><FileJson className="h-3.5 w-3.5" />JSON</Button>
      <Button variant="ghost" onClick={() => dl("pdf")}><Download className="h-3.5 w-3.5" />PDF</Button>
      {ai && <Button variant="ghost" onClick={() => dl("pdf", true)}><Download className="h-3.5 w-3.5" />PDF with AI</Button>}
      {err && <span className="text-xs text-critical">{err}</span>}
    </>
  );
}

function caseAI(caseId: number) {
  return (question: string | undefined, history: ChatTurn[]) => api.aiExplain({ context_type: "investigation", context_id: String(caseId), question, history });
}

function RunIssue({ runId, caseId }: { runId: number; caseId: number | null }) {
  const r = useQuery({ queryKey: ["run", runId], queryFn: () => api.run(runId) });
  const c = useCase(caseId);
  const store = useAIStore();
  if (r.isError) return <ErrorState error={r.error} onRetry={() => r.refetch()} />;
  if (!r.data) return <LoadingBlock rows={6} />;
  const d = r.data;
  return (
    <Story title={`Failed check · ${d.run.rule_name}`} badge={<StatusBadge status={d.run.status} />}
      problem={<p>Rule <code>{d.run.rule_name}</code> failed on <code>{d.run.source_table}</code> with <strong>{fmtInt(d.run.violation_count)}</strong> violation(s).
        {d.violation_records_missing && <span className="text-ink-3"> The record keys were not stored in monitoring.rule_violations.</span>}
        {!d.violation_records_missing && d.violations.items.length > 0 && <> Records: <code className="text-xs">{d.violations.items.slice(0, 6).map((v) => v.record_key).join(", ")}</code></>}</p>}
      detection={<RuleDetection run={d.run} rule={d.rule} />}
      caseDetail={caseId ? (c.data ?? "loading") : null}
      impact={c.data?.report ? { source: c.data.report.source_table, items: c.data.report.downstream_impact } : { source: d.run.source_table, items: d.impact.map((i) => ({ dataset: i.affected_dataset, depth: i.dependency_depth })) }}
      explain={caseId ? caseAI(caseId) : (question, history) => api.aiExplain({ context_type: "run", context_id: String(runId), question, history })}
      onResult={caseId ? store.add : undefined}
      actions={caseId ? <Downloads caseId={caseId} /> : undefined} monitorHref={`/?run=${runId}`} />
  );
}

function CaseIssue({ caseId }: { caseId: number }) {
  const c = useCase(caseId);
  const runId = c.data?.linked_run?.run_id;
  const r = useQuery({ queryKey: ["run", runId], queryFn: () => api.run(runId!), enabled: !!runId });
  const store = useAIStore();
  if (c.isError) return <ErrorState error={c.error} onRetry={() => c.refetch()} />;
  if (!c.data) return <LoadingBlock rows={6} />;
  const d = c.data;
  if (d.case.investigation_type === "METRIC_ANOMALY") {
    return <EmptyState title="Item not available" message="Select a case or failed check from the list." />;
  }
  const detection = d.linked_run ? (r.data ? <RuleDetection run={r.data.run} rule={r.data.rule} /> : <LoadingBlock rows={2} />)
    : <p className="text-ink-3">No rule execution is linked to this case.</p>;
  return (
    <Story title={`Case #${d.case.case_id} · ${INVESTIGATION_TYPES[d.case.investigation_type]?.label ?? d.case.investigation_type}`} badge={<StatusBadge status={d.case.status} />}
      problem={<p>{INVESTIGATION_TYPES[d.case.investigation_type]?.what ?? d.case.investigation_type} Source dataset: <code>{d.case.source_table}</code>.</p>}
      detection={detection} caseDetail={d}
      impact={d.report ? { source: d.report.source_table, items: d.report.downstream_impact } : null}
      explain={caseAI(caseId)} onResult={store.add} actions={<Downloads caseId={caseId} />}
      monitorHref={d.linked_run ? `/?run=${d.linked_run.run_id}` : undefined} />
  );
}

function DemoDetails({ demoRunId }: { demoRunId: number }) {
  const q = useQuery({ queryKey: ["demo-run", demoRunId], queryFn: () => demoApi.run(demoRunId), retry: 0 });
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return <LoadingBlock rows={6} />;
  const x = q.data;
  const d: CaseDetail | null = x.investigation ? {
    case: x.investigation.case, report: x.investigation.report, hypotheses: x.investigation.hypotheses, evidence: x.investigation.evidence,
    linked_run: x.monitoring?.run ?? null, referenced_observations: [],
  } : null;
  return (
    <Story title={`Demo run #${demoRunId}`}
      badge={<span className="inline-flex items-center gap-1 rounded border border-warning/60 bg-warning/15 px-1.5 py-0.5 text-[11px] font-semibold"><FlaskConical className="h-3 w-3" />DEMO DATA · datadoc_demo</span>}
      problem={<p>A fault was injected on purpose by Demo Lab ({x.demo_run.scenario_code}) into the isolated copy.</p>}
      detection={x.monitoring ? <RuleDetection run={x.monitoring.run} rule={x.monitoring.rule} />
        : <p className="text-ink-3">No rule execution is recorded for this demo run.</p>}
      caseDetail={d}
      impact={d?.report ? { source: d.report.source_table, items: d.report.downstream_impact } : null}
      explain={(question) => demoApi.explain(demoRunId, question)}
      monitorHref={`/?demo_run=${demoRunId}`}
      actions={<Link to={`/demo-lab?run=${demoRunId}`} className="inline-flex items-center gap-1 text-xs text-accent hover:underline">Open in Demo Lab <ArrowRight className="h-3 w-3" /></Link>} />
  );
}
