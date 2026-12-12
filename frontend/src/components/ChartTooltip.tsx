import type { ReactNode } from "react";

interface Item { name?: string | number; value?: unknown; color?: string; dataKey?: unknown; payload?: Record<string, unknown> }

/** Shared tooltip shell for Recharts: text uses ink tokens; color appears only as the key swatch. */
export function ChartTooltip({ active, payload, label, labelFormatter, valueFormatter, extra }: {
  active?: boolean; payload?: Item[]; label?: unknown;
  labelFormatter?: (l: unknown) => ReactNode; valueFormatter?: (v: unknown, name?: string) => ReactNode;
  extra?: (p: Record<string, unknown>) => ReactNode;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="pointer-events-none rounded-md border border-line bg-raised px-2.5 py-2 text-xs shadow-lg">
      <div className="mb-1 font-medium">{labelFormatter ? labelFormatter(label) : String(label ?? "")}</div>
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-2 text-ink-2">
          <span className="h-2 w-2 rounded-sm" style={{ background: p.color }} aria-hidden />
          <span>{p.name}</span>
          <span className="num ml-auto pl-3 font-medium text-ink">{valueFormatter ? valueFormatter(p.value, String(p.name)) : String(p.value)}</span>
        </div>
      ))}
      {extra && payload[0]?.payload && extra(payload[0].payload)}
    </div>
  );
}
