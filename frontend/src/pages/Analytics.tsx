import { useQuery } from "@tanstack/react-query";
import { useState, type ReactElement } from "react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, LabelList, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { ChartTooltip } from "../components/ChartTooltip";
import { AskAI } from "../components/AskAI";
import { Button, EmptyState, ErrorState, Skeleton, StatTile } from "../components/ui";
import { api } from "../lib/api";
import { fmtCompact, fmtDate, fmtInt, fmtMoney, fmtMoney2, fmtMonth, fmtPct } from "../lib/format";
import { useTheme } from "../lib/theme";

const PRESETS: { label: string; from?: string; to?: string }[] = [
  { label: "All time" }, { label: "2016", from: "2016-01-01", to: "2016-12-31" },
  { label: "2017", from: "2017-01-01", to: "2017-12-31" }, { label: "2018", from: "2018-01-01", to: "2018-12-31" },
];

/** Business Analytics (Beta): outputs of analytics.order_summary, daily_kpis and monthly_revenue_mv. */
export function AnalyticsPage() {
  const { chart } = useTheme();
  const [preset, setPreset] = useState(0);
  const range = [PRESETS[preset].from, PRESETS[preset].to] as const;
  const summary = useQuery({ queryKey: ["an-summary", ...range], queryFn: () => api.analyticsSummary(...range) });
  const daily = useQuery({ queryKey: ["an-daily", ...range], queryFn: () => api.analyticsDaily(...range) });
  const monthly = useQuery({ queryKey: ["an-monthly"], queryFn: api.analyticsMonthly });
  const t = summary.data?.totals;
  const axis = { tick: { fill: chart.axis, fontSize: 11 }, tickLine: false } as const;

  return (
    <div className="space-y-6">
      <header className="flex items-center gap-2.5">
        <h1 className="text-xl font-semibold tracking-tight">Business Analytics</h1>
        <span className="rounded border border-line px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-3">Beta</span>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink-2">Business insights from SQL views over the Olist relational data. Values in Brazilian reais (R$).</p>
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Period">
          {PRESETS.map((p, i) => <Button key={p.label} variant={preset === i ? "primary" : "ghost"} onClick={() => setPreset(i)}>{p.label}</Button>)}
          <span className="ml-2"><AskAI variant="secondary" label="Explain KPIs" title="Business KPIs" explain={(question, history) => api.aiExplain({ context_type: "analytics", question, history })} /></span>
        </div>
      </div>

      {summary.isError ? <ErrorState error={summary.error} onRetry={() => summary.refetch()} /> : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {!t ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[88px]" />) : (
            <>
              <StatTile label="Total orders" value={fmtInt(t.total_orders)} hint={`${fmtDate(t.first_order_date)} – ${fmtDate(t.last_order_date)}`} />
              <StatTile label="Delivered orders" value={fmtInt(t.delivered_orders)} hint={t.total_orders ? `${fmtPct((t.delivered_orders / t.total_orders) * 100)} of orders` : undefined} />
              <StatTile label="Delivered revenue" value={fmtMoney(t.revenue)} hint="sum of payments, delivered" />
              <StatTile label="Avg order value" value={fmtMoney2(t.average_order_value)} hint="delivered orders" />
            </>
          )}
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <ChartBox title="Daily orders" sub="analytics.daily_kpis.total_orders" loading={daily.isLoading} error={daily.error} empty={!daily.data?.length}>
          <LineChart data={daily.data} margin={{ top: 4, right: 8, bottom: 0, left: -8 }}>
            <CartesianGrid stroke={chart.grid} vertical={false} />
            <XAxis dataKey="order_date" tickFormatter={fmtDate} minTickGap={56} axisLine={{ stroke: chart.grid }} {...axis} />
            <YAxis axisLine={false} tickFormatter={fmtCompact} {...axis} />
            <Tooltip content={<ChartTooltip labelFormatter={(l) => fmtDate(String(l))} valueFormatter={fmtInt}
              extra={(p) => <div className="mt-1 text-[11px] text-ink-3">Delivered {fmtInt(p.delivered_orders)} · Canceled {fmtInt(p.canceled_orders)}</div>} />} />
            <Line isAnimationActive={false} dataKey="total_orders" name="Orders" stroke={chart.series[0]} strokeWidth={1.5} dot={false} activeDot={{ r: 4 }} />
          </LineChart>
        </ChartBox>
        <ChartBox title="Daily revenue" sub="analytics.daily_kpis.revenue (delivered orders)" loading={daily.isLoading} error={daily.error} empty={!daily.data?.length}>
          <AreaChart data={daily.data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={chart.grid} vertical={false} />
            <XAxis dataKey="order_date" tickFormatter={fmtDate} minTickGap={56} axisLine={{ stroke: chart.grid }} {...axis} />
            <YAxis axisLine={false} tickFormatter={fmtCompact} {...axis} />
            <Tooltip content={<ChartTooltip labelFormatter={(l) => fmtDate(String(l))} valueFormatter={fmtMoney2}
              extra={(p) => <div className="mt-1 text-[11px] text-ink-3">AOV {fmtMoney2(p.average_order_value)}</div>} />} />
            <Area isAnimationActive={false} dataKey="revenue" name="Revenue" stroke={chart.series[0]} fill={chart.series[0]} fillOpacity={0.1} strokeWidth={1.5} />
          </AreaChart>
        </ChartBox>
        <ChartBox title="Monthly revenue" sub="analytics.monthly_revenue_mv (materialized view, as of its last refresh)" loading={monthly.isLoading} error={monthly.error} empty={!monthly.data?.rows.length}
          note={monthly.data?.rows.some((r) => r.revenue == null) ? "Months with no stored revenue in the materialized view are left empty, not shown as zero." : undefined}>
          <BarChart data={monthly.data?.rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid stroke={chart.grid} vertical={false} />
            <XAxis dataKey="month" tickFormatter={fmtMonth} minTickGap={16} axisLine={{ stroke: chart.grid }} {...axis} />
            <YAxis axisLine={false} tickFormatter={fmtCompact} {...axis} />
            <Tooltip cursor={{ fill: chart.grid, opacity: 0.4 }} content={<ChartTooltip labelFormatter={(l) => fmtMonth(String(l))} valueFormatter={fmtMoney2}
              extra={(p) => <div className="mt-1 text-[11px] text-ink-3">{fmtInt(p.total_orders)} orders</div>} />} />
            <Bar isAnimationActive={false} dataKey="revenue" name="Revenue" fill={chart.series[0]} radius={[3, 3, 0, 0]} maxBarSize={24} />
          </BarChart>
        </ChartBox>
        <ChartBox title="Orders by status" sub="COUNT(*) by order_status over analytics.order_summary" loading={summary.isLoading} error={summary.error} empty={!summary.data?.status_distribution.length}
          note="Square-root scale so small statuses stay visible; exact counts are labelled.">
          <BarChart data={summary.data?.status_distribution} layout="vertical" margin={{ top: 0, right: 56, bottom: 0, left: 8 }}>
            <XAxis type="number" hide scale="sqrt" />
            <YAxis type="category" dataKey="order_status" width={80} axisLine={false} {...axis} />
            <Tooltip cursor={{ fill: chart.grid, opacity: 0.4 }} content={<ChartTooltip valueFormatter={fmtInt} />} />
            <Bar isAnimationActive={false} dataKey="orders" name="Orders" fill={chart.series[0]} radius={[0, 3, 3, 0]} maxBarSize={14}>
              <LabelList dataKey="orders" position="right" formatter={(v: number) => fmtInt(v)} style={{ fill: chart.ink2, fontSize: 11 }} />
            </Bar>
          </BarChart>
        </ChartBox>
      </div>
    </div>
  );
}

function ChartBox({ title, sub, loading, error, empty, note, children }: {
  title: string; sub: string; loading: boolean; error: unknown; empty: boolean; note?: string; children: ReactElement;
}) {
  return (
    <section className="rounded-lg border border-line bg-surface p-4">
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="mb-3 font-mono text-[10px] text-ink-3">{sub}</p>
      {error ? <ErrorState error={error} /> : loading ? <Skeleton className="h-52" /> : empty ? <EmptyState title="No rows returned" /> : (
        <div className="h-52" role="img" aria-label={`${title} chart`}><ResponsiveContainer>{children}</ResponsiveContainer></div>
      )}
      {note && <p className="mt-2 text-[11px] text-ink-3">{note}</p>}
    </section>
  );
}
