import {
  AlertTriangle, ArrowRight, BadgeCheck, Bot, Briefcase, Check, ChevronRight, CircleAlert, CircleHelp, ClipboardList,
  Copy, FlaskConical, Lightbulb, ListChecks, ShieldAlert, ShieldCheck, Workflow, Wrench,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { fmtDateTime } from "../lib/format";
import type { AIAnalysis, AIResponse } from "../lib/types";
import { Notice, cx } from "./ui";

// ---------------------------------------------------------------- simple view

/** The four plain-language parts. Falls back to the detailed fields for older or demo responses. */
export function simpleParts(a: AIAnalysis) {
  const order = { supported: 0, plausible: 1, speculative: 2 } as const;
  const topCause = [...a.possible_causes].sort((x, y) => order[x.likelihood] - order[y.likelihood])[0];
  const impactSets = a.business_impact.flatMap((b) => b.affected_datasets);
  return {
    problem: a.problem?.trim() || a.issue_summary || a.answer,
    reason: a.reason?.trim()
      || (topCause ? `${topCause.cause}. ${topCause.reasoning}` : a.uncertainty[0] || ""),
    path: a.data_path?.length ? a.data_path : Array.from(new Set(impactSets)),
    link: a.data_link?.trim() || a.business_impact.map((b) => b.impact).join(" "),
    steps: a.solution_steps?.length
      ? a.solution_steps
      : [...a.corrective_actions.map((c) => c.action), ...a.next_investigation_steps].slice(0, 4),
  };
}

function Card({ n, icon: Icon, title, tone, children }: {
  n: number; icon: typeof Bot; title: string; tone: "problem" | "reason" | "link" | "solution"; children: ReactNode;
}) {
  const { bar, text } = {
    problem: { bar: "bg-critical", text: "text-critical" },
    reason: { bar: "bg-serious", text: "text-serious" },
    link: { bar: "bg-accent", text: "text-accent" },
    solution: { bar: "bg-good", text: "text-good" },
  }[tone];
  return (
    <section className="flex overflow-hidden rounded-lg border border-line bg-surface" aria-label={title}>
      <div className={cx("w-1.5 shrink-0", bar)} aria-hidden />
      <div className="min-w-0 flex-1 p-4">
        <h3 className="mb-2 flex items-center gap-2 text-base font-semibold text-ink">
          <span className={cx("flex h-6 w-6 items-center justify-center rounded-full bg-line/60 text-xs", text)}>{n}</span>
          <Icon className={cx("h-5 w-5", text)} aria-hidden />
          {title}
        </h3>
        <div className="text-sm leading-relaxed text-ink">{children}</div>
      </div>
    </section>
  );
}

function SqlSteps({ items }: { items: NonNullable<AIAnalysis["solution_sql"]> }) {
  const [copied, setCopied] = useState<number | null>(null);
  const copy = (i: number, sql: string) => {
    navigator.clipboard?.writeText(sql).then(() => { setCopied(i); setTimeout(() => setCopied(null), 1500); }).catch(() => undefined);
  };
  return (
    <div className="mt-3 space-y-3" aria-label="SQL solution">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-3">SQL to check and fix it</p>
      {items.map((s, i) => (
        <figure key={i} className="min-w-0">
          <figcaption className="mb-1 flex items-center gap-2 text-xs">
            <span className={cx("rounded px-1.5 py-0.5 font-semibold uppercase",
              s.kind === "fix" ? "bg-serious/15 text-serious" : "bg-accent/10 text-accent")}>{s.kind === "fix" ? "Fix" : "Check"}</span>
            <span className="flex-1 text-ink-2">{s.step}</span>
            <button type="button" onClick={() => copy(i, s.sql)} className="focus-ring inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[11px] text-ink-2 hover:text-ink">
              {copied === i ? <><Check className="h-3 w-3" aria-hidden />Copied</> : <><Copy className="h-3 w-3" aria-hidden />Copy</>}
            </button>
          </figcaption>
          <pre className="overflow-x-auto rounded-md border border-line bg-raised p-3 font-mono text-xs leading-relaxed text-ink">{s.sql}</pre>
        </figure>
      ))}
    </div>
  );
}

function SimpleView({ a, demo, removedSql }: { a: AIAnalysis; demo: boolean; removedSql?: string[] }) {
  const p = simpleParts(a);
  const missing = <span className="text-ink-3">Not available from the stored evidence.</span>;
  return (
    <div className="space-y-3">
      <Card n={1} icon={CircleAlert} title="Problem" tone="problem"><p>{p.problem || missing}</p></Card>
      {!demo && (
        <>
          <Card n={2} icon={Lightbulb} title="Reason" tone="reason"><p>{p.reason || missing}</p></Card>
          <Card n={3} icon={Workflow} title="How the data is linked" tone="link">
            {p.path.length > 0 && (
              <div className="mb-2 flex flex-wrap items-center gap-1.5" aria-label="Data flow">
                {p.path.map((d, i) => (
                  <span key={`${d}-${i}`} className="flex items-center gap-1.5">
                    {i > 0 && <ArrowRight className="h-4 w-4 text-ink-3" aria-label="flows into" />}
                    <code className="rounded-md border border-line bg-raised px-2 py-0.5 text-xs">{d}</code>
                  </span>
                ))}
              </div>
            )}
            {p.link ? <p>{p.link}</p> : !p.path.length && missing}
          </Card>
          <Card n={4} icon={ListChecks} title="Solution" tone="solution">
            {p.steps.length ? (
              <ol className="list-decimal space-y-1 pl-5">{p.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            ) : missing}
            {!!a.solution_sql?.length && <SqlSteps items={a.solution_sql} />}
            {!!removedSql?.length && (
              <p className="mt-2 text-xs text-serious">{removedSql.length} unsafe SQL suggestion(s) were removed by DataDoc’s safety filter.</p>
            )}
            <p className="mt-2 text-xs text-ink-3">Suggestions only. DataDoc never runs this SQL; a person must review it first.</p>
          </Card>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- technical details (unchanged content)

function Section({ icon: Icon, title, children, tone }: { icon: typeof Bot; title: string; children: ReactNode; tone?: "fact" | "ai" | "rec" }) {
  const badge = tone === "fact" ? "Database evidence" : tone === "rec" ? "AI recommendation" : "AI interpretation";
  return (
    <section className="border-t border-line pt-3">
      <h3 className="mb-2 flex flex-wrap items-center gap-2 text-xs font-semibold">
        <Icon className="h-4 w-4 text-ink-3" aria-hidden />
        {title}
        <span className={cx(
          "rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide",
          tone === "fact" ? "bg-accent/10 text-accent" : "bg-warning/15 text-ink-2",
        )}>{badge}</span>
      </h3>
      {children}
    </section>
  );
}

function Refs({ refs }: { refs: string[] }) {
  if (!refs.length) return <span className="ml-1 text-[10px] text-serious">(no citation)</span>;
  return (
    <span className="ml-1 inline-flex flex-wrap gap-1 align-middle">
      {refs.map((r) => (
        <span key={r} className="rounded bg-accent/10 px-1 font-mono text-[10px] text-accent" title="Evidence reference from the database">{r}</span>
      ))}
    </span>
  );
}

const LIKELIHOOD: Record<string, string> = {
  supported: "text-good border-good/30",
  plausible: "text-serious border-serious/40",
  speculative: "text-ink-3 border-line",
};

function List({ items }: { items: string[] }) {
  if (!items.length) return <p className="text-xs text-ink-3">None provided.</p>;
  return (
    <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-ink-2 marker:text-ink-3">
      {items.map((t, i) => <li key={i}>{t}</li>)}
    </ul>
  );
}

function Details({ response }: { response: AIResponse }) {
  const a = response.analysis;
  const g = response.grounding;
  const demo = response.mode === "demo";
  return (
    <div className="space-y-3 pt-3">
      <Notice tone="ai" title={demo ? "Demonstration mode — not AI analysis" : `AI interpretation · ${response.model ?? response.provider}`}>
        {response.disclaimer}
        <span className="mt-1 block text-[11px] text-ink-3">
          Generated {fmtDateTime(response.generated_at)}
          {response.served_by_fallback && " · served by fallback model"}
          {response.request_id && ` · ${response.request_id}`}
        </span>
      </Notice>

      <div className={cx("flex items-start gap-2 rounded-md border px-3 py-2 text-[11px]",
        g.is_grounded ? "border-good/30 bg-good/5" : "border-serious/40 bg-serious/10")}>
        {g.is_grounded ? <ShieldCheck className="h-4 w-4 shrink-0 text-good" aria-hidden /> : <ShieldAlert className="h-4 w-4 shrink-0 text-serious" aria-hidden />}
        <div className="text-ink-2">
          <span className="font-semibold text-ink">{g.is_grounded ? "Grounding check passed" : "Grounding check: review needed"}</span>
          {" — "}cited {g.cited_refs.length} of {g.allowed_ref_count} available evidence refs.
          {g.unknown_refs.length > 0 && <> Removed unknown refs: <span className="font-mono">{g.unknown_refs.join(", ")}</span>.</>}
          {g.downgraded_causes.length > 0 && <> {g.downgraded_causes.length} cause(s) downgraded to “plausible” (no valid citation).</>}
          {g.uncited_statements.length > 0 && <> {g.uncited_statements.length} statement(s) lack a citation.</>}
        </div>
      </div>

      <div>
        <p className="text-sm leading-relaxed">{a.answer}</p>
        {a.issue_summary && <p className="mt-2 text-xs text-ink-2"><span className="font-semibold text-ink">Summary: </span>{a.issue_summary}</p>}
      </div>

      <Section icon={ClipboardList} title="What the database evidence shows" tone="fact">
        {a.evidence_findings.length ? (
          <ul className="space-y-1.5 text-xs leading-relaxed text-ink-2">
            {a.evidence_findings.map((f, i) => <li key={i}>{f.statement}<Refs refs={f.evidence_refs} /></li>)}
          </ul>
        ) : <p className="text-xs text-ink-3">None provided.</p>}
      </Section>

      {a.supported_findings.length > 0 && (
        <Section icon={BadgeCheck} title="Supported findings" tone="fact">
          <ul className="space-y-1.5 text-xs leading-relaxed text-ink-2">
            {a.supported_findings.map((f, i) => <li key={i}>{f.statement}<Refs refs={f.evidence_refs} /></li>)}
          </ul>
        </Section>
      )}

      {!demo && (
        <Section icon={Lightbulb} title="Possible causes">
          {a.possible_causes.length ? (
            <ul className="space-y-2">
              {a.possible_causes.map((c, i) => (
                <li key={i} className="text-xs leading-relaxed">
                  <span className={cx("mr-1.5 inline-block rounded border px-1 text-[10px] font-semibold uppercase", LIKELIHOOD[c.likelihood])}>{c.likelihood}</span>
                  <span className="font-medium">{c.cause}</span>
                  <span className="block text-ink-2">{c.reasoning}<Refs refs={c.evidence_refs} /></span>
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-ink-3">None provided.</p>}
        </Section>
      )}

      <Section icon={CircleHelp} title="Uncertainty & missing evidence">
        <List items={a.uncertainty} />
      </Section>

      {!demo && (
        <>
          <Section icon={Briefcase} title="Potential business impact">
            {a.business_impact.length ? (
              <ul className="space-y-1.5 text-xs leading-relaxed text-ink-2">
                {a.business_impact.map((b, i) => (
                  <li key={i}>
                    <span className="mr-1 text-[10px] font-semibold uppercase text-ink-3">[{b.certainty}]</span>
                    {b.impact}
                    {b.affected_datasets.length > 0 && <span className="ml-1 font-mono text-[10px] text-ink-3">{b.affected_datasets.join(", ")}</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-ink-3">None provided.</p>}
          </Section>
          <Section icon={FlaskConical} title="Suggested next investigation steps" tone="rec"><List items={a.next_investigation_steps} /></Section>
          <Section icon={Wrench} title="Possible corrective actions (for human review)" tone="rec">
            {a.corrective_actions.length ? (
              <ul className="space-y-2 text-xs leading-relaxed">
                {a.corrective_actions.map((c, i) => (
                  <li key={i}>
                    <span className="font-medium">{c.action}</span>
                    <span className="block text-ink-2">{c.rationale}</span>
                    <span className="text-[10px] font-semibold uppercase text-serious">Requires human approval · not executed</span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-ink-3">None provided.</p>}
          </Section>
          <Section icon={AlertTriangle} title="Risks & precautions" tone="rec"><List items={a.risks_and_precautions} /></Section>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- main

export function AIExplanation({ response, showAnswer = false }: { response: AIResponse; showAnswer?: boolean }) {
  const a = response.analysis;
  const g = response.grounding;
  const demo = response.mode === "demo";
  return (
    <article className="space-y-3" aria-label="AI explanation">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {demo ? (
          <span className="rounded-full bg-warning/15 px-2 py-0.5 font-medium text-ink-2">Demonstration mode — not AI</span>
        ) : g.is_grounded ? (
          <span className="flex items-center gap-1 rounded-full bg-good/10 px-2 py-0.5 font-medium text-good">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />Based on stored database evidence
          </span>
        ) : (
          <span className="flex items-center gap-1 rounded-full bg-serious/10 px-2 py-0.5 font-medium text-serious">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden />Some statements need review
          </span>
        )}
      </div>

      {g.contains_sql_write_statement && (
        <Notice tone="warning" title="Contains SQL write syntax">
          The response mentions a data-modifying SQL statement. It is shown as text only and was never executed. Do not run it without review.
        </Notice>
      )}

      {showAnswer && a.answer && <p className="rounded-lg bg-raised p-3 text-sm leading-relaxed">{a.answer}</p>}

      <SimpleView a={a} demo={demo} removedSql={g.removed_sql} />

      <details className="group rounded-lg border border-line px-3 py-2" open={demo}>
        <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-ink-2 hover:text-ink">
          <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" aria-hidden />
          Show technical details (evidence, citations, risks)
        </summary>
        <Details response={response} />
      </details>
    </article>
  );
}
