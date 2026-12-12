import {
  AlertTriangle, CheckCircle2, CircleDashed, Info, Loader2, OctagonAlert, SearchX, XCircle,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { ApiError } from "../lib/api";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Card({ title, subtitle, actions, children, className, bodyClass, id }: {
  title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string;
  bodyClass?: string; id?: string;
}) {
  return (
    <section id={id} className={cx("min-w-0 rounded-xl border border-line bg-surface", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-line px-4 py-3">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold">{title}</h2>}
            {subtitle && <p className="mt-0.5 text-xs text-ink-3">{subtitle}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cx("p-4", bodyClass)}>{children}</div>
    </section>
  );
}

export function StatTile({ label, value, hint, icon: Icon, tone, title }: {
  label: string; value: ReactNode; hint?: ReactNode; icon?: LucideIcon; tone?: "good" | "critical" | "warning";
  title?: string;
}) {
  const toneClass = tone === "good" ? "text-good" : tone === "critical" ? "text-critical" : tone === "warning" ? "text-serious" : "text-ink-3";
  return (
    <div className="rounded-xl border border-line bg-surface p-4" title={title}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-ink-3">{label}</span>
        {Icon && <Icon className={cx("h-4 w-4", toneClass)} aria-hidden />}
      </div>
      <div className="num mt-2 text-2xl font-semibold tracking-tight">{value}</div>
      {hint && <div className="mt-1 text-xs text-ink-2">{hint}</div>}
    </div>
  );
}

const STATUS: Record<string, { icon: LucideIcon; cls: string; label?: string }> = {
  PASS: { icon: CheckCircle2, cls: "text-good bg-good/10 border-good/30" },
  FAIL: { icon: XCircle, cls: "text-critical bg-critical/10 border-critical/30" },
  ERROR: { icon: OctagonAlert, cls: "text-critical bg-critical/10 border-critical/30" },
  RUNNING: { icon: Loader2, cls: "text-accent bg-accent/10 border-accent/30" },
  SUPPORTED: { icon: CheckCircle2, cls: "text-good bg-good/10 border-good/30" },
  REJECTED: { icon: XCircle, cls: "text-ink-2 bg-line/60 border-line" },
  REFUTED: { icon: XCircle, cls: "text-ink-2 bg-line/60 border-line", label: "Refuted" },
  INCONCLUSIVE: { icon: CircleDashed, cls: "text-serious bg-serious/10 border-serious/40" },
  COMPLETED: { icon: CheckCircle2, cls: "text-ink-2 bg-line/50 border-line", label: "Completed" },
  FAILED: { icon: XCircle, cls: "text-critical bg-critical/10 border-critical/30", label: "Failed" },
  ACTIVE: { icon: CheckCircle2, cls: "text-ink-2 bg-line/50 border-line", label: "Active" },
  INACTIVE: { icon: CircleDashed, cls: "text-ink-3 bg-line/30 border-line", label: "Inactive" },
  OPEN: { icon: CircleDashed, cls: "text-accent bg-accent/10 border-accent/30" },
  NOT_TESTED: { icon: CircleDashed, cls: "text-ink-3 bg-line/30 border-line", label: "Not tested" },
  PENDING: { icon: CircleDashed, cls: "text-ink-3 bg-line/30 border-line", label: "Pending" },
  UNAVAILABLE: { icon: CircleDashed, cls: "text-ink-3 bg-line/30 border-line", label: "Unavailable" },
  NOT_RUN: { icon: CircleDashed, cls: "text-ink-3 bg-line/30 border-line", label: "Not run" },
  NO_RESULT: { icon: CircleDashed, cls: "text-ink-3 bg-line/30 border-line", label: "No result stored" },
};

export function StatusBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <span className="text-xs text-ink-3">No run</span>;
  const s = STATUS[status] ?? { icon: Info, cls: "text-ink-2 bg-line/50 border-line" };
  const Icon = s.icon;
  return (
    <span className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium", s.cls)}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {s.label ?? status}
    </span>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton", className)} aria-hidden />;
}

export function LoadingBlock({ rows = 3, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div className="space-y-2" role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-8 w-full" />
      ))}
    </div>
  );
}

export function EmptyState({ title, message, icon: Icon = SearchX }: { title: string; message?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      <Icon className="h-8 w-8 text-ink-3" aria-hidden />
      <p className="text-sm font-medium">{title}</p>
      {message && <p className="max-w-md text-xs text-ink-2">{message}</p>}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const msg = error instanceof ApiError ? error.message : error instanceof Error ? error.message : "Unknown error";
  const status = error instanceof ApiError ? error.status : undefined;
  return (
    <div role="alert" className="flex flex-col items-center gap-2 rounded-lg border border-critical/30 bg-critical/5 px-4 py-8 text-center">
      <OctagonAlert className="h-7 w-7 text-critical" aria-hidden />
      <p className="text-sm font-medium">Could not load data{status ? ` (${status})` : ""}</p>
      <p className="max-w-md text-xs text-ink-2">
        {msg}. {status === 503 || status === undefined ? "Check that PostgreSQL and the dashboard API are running." : ""}
      </p>
      {onRetry && (
        <button onClick={onRetry} className="focus-ring mt-1 rounded-md border border-line bg-raised px-3 py-1.5 text-xs font-medium hover:bg-line/40">
          Retry
        </button>
      )}
    </div>
  );
}

export function Notice({ tone = "info", children, title }: { tone?: "info" | "warning" | "ai"; children: ReactNode; title?: string }) {
  const cls = tone === "warning" ? "border-serious/40 bg-serious/10" : tone === "ai" ? "border-warning/50 bg-warning/10" : "border-accent/30 bg-accent/5";
  const Icon = tone === "warning" ? AlertTriangle : Info;
  return (
    <div className={cx("flex gap-2.5 rounded-lg border px-3 py-2.5 text-xs leading-relaxed text-ink-2", cls)}>
      <Icon className={cx("mt-0.5 h-4 w-4 shrink-0", tone === "warning" ? "text-serious" : "text-accent")} aria-hidden />
      <div>
        {title && <p className="mb-0.5 font-semibold text-ink">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function Button({ children, onClick, variant = "secondary", disabled, type = "button", title, className }: {
  children: ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "ghost"; disabled?: boolean;
  type?: "button" | "submit"; title?: string; className?: string;
}) {
  const v = variant === "primary"
    ? "bg-accent text-white hover:bg-accent/90 border-transparent"
    : variant === "ghost" ? "border-transparent hover:bg-line/50 text-ink-2" : "border-line bg-raised hover:bg-line/40";
  return (
    <button type={type} title={title} disabled={disabled} onClick={onClick}
      className={cx("focus-ring inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50", v, className)}>
      {children}
    </button>
  );
}

export function Select({ label, value, onChange, options, allLabel = "All" }: {
  label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; allLabel?: string;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-[11px] font-medium uppercase tracking-wide text-ink-3">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)}
        className="focus-ring h-8 rounded-md border border-line bg-raised px-2 text-xs normal-case tracking-normal text-ink">
        <option value="">{allLabel}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

/** Simple accessible table with horizontal scroll on narrow screens. */
export function Table({ head, children, caption }: { head: ReactNode[]; children: ReactNode; caption?: string }) {
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-[560px] text-left text-xs">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr className="border-b border-line text-[11px] uppercase tracking-wide text-ink-3">
            {head.map((h, i) => <th key={i} scope="col" className="whitespace-nowrap px-2 py-2 font-medium first:pl-0">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, className, mono }: { children: ReactNode; className?: string; mono?: boolean }) {
  return <td className={cx("px-2 py-2 align-top first:pl-0", mono && "font-mono text-[11px]", className)}>{children}</td>;
}

export function JsonBlock({ value }: { value: unknown }) {
  return (
    <pre className="max-h-64 overflow-auto rounded-md border border-line bg-raised p-2 font-mono text-[11px] leading-relaxed text-ink-2">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

/** A page section: short heading, one or two sentences of context, then content. */
export function Section({ id, title, intro, actions, children, className }: {
  id?: string; title: ReactNode; intro?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string;
}) {
  return (
    <section id={id} className={cx("mb-12 min-w-0 scroll-mt-6", className)}>
      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
          {intro && <div className="mt-1 max-w-3xl text-sm leading-relaxed text-ink-2">{intro}</div>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** Optional technical detail, closed by default ("View database logic"). */
export function DbLogic({ title = "View database logic", children }: { title?: string; children: ReactNode }) {
  return (
    <details className="group rounded-lg border border-line bg-surface">
      <summary className="focus-ring flex cursor-pointer list-none items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-accent hover:bg-line/30">
        <span className="inline-block transition group-open:rotate-90" aria-hidden>›</span>{title}
      </summary>
      <div className="space-y-3 border-t border-line px-3 py-3 text-xs leading-relaxed text-ink-2">{children}</div>
    </details>
  );
}

export function CodeBlock({ code, label }: { code: string; label?: string }) {
  return (
    <figure className="min-w-0">
      {label && <figcaption className="mb-1 text-[11px] text-ink-3">{label}</figcaption>}
      <pre className="overflow-x-auto rounded-md border border-line bg-raised p-3 font-mono text-[11px] leading-relaxed text-ink">{code}</pre>
    </figure>
  );
}

/** Renders a JSONB object as a readable two-column table; nested values stay compact JSON. */
export function JsonTable({ value }: { value: unknown }) {
  if (value == null || typeof value !== "object" || Array.isArray(value)) return <JsonBlock value={value} />;
  const rows = Object.entries(value as Record<string, unknown>);
  if (!rows.length) return <p className="text-xs text-ink-3">Empty.</p>;
  const label = (k: string) => k.replace(/_/g, " ");
  return (
    <dl className="divide-y divide-line rounded-md border border-line text-xs">
      {rows.map(([k, v]) => (
        <div key={k} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 px-3 py-1.5">
          <dt className="text-ink-2 first-letter:uppercase">{label(k)}</dt>
          <dd className="num min-w-0 break-words font-medium">
            {v == null ? <span className="text-ink-3">null</span> : typeof v === "object" ? <span className="font-mono text-[11px] font-normal">{JSON.stringify(v)}</span>
              : typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 4 }) : String(v)}
          </dd>
        </div>
      ))}
    </dl>
  );
}
