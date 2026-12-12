const nf = new Intl.NumberFormat("en-US");
const cf = new Intl.NumberFormat("en-US", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const cf2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

export const fmtInt = (v: unknown) => (isNum(v) ? nf.format(Math.round(v)) : "—");
export const fmtCompact = (v: unknown) => (isNum(v) ? compact.format(v) : "—");
/** Olist values are Brazilian reais. */
export const fmtMoney = (v: unknown) => (isNum(v) ? cf.format(v) : "—");
export const fmtMoney2 = (v: unknown) => (isNum(v) ? cf2.format(v) : "—");
export const fmtPct = (v: unknown, digits = 1) => (isNum(v) ? `${v.toFixed(digits)}%` : "—");

export function fmtDateTime(v: string | null | undefined): string {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleString("en-GB", { year: "numeric", month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function fmtDate(v: string | null | undefined): string {
  if (!v) return "—";
  const d = new Date(v.length === 10 ? `${v}T00:00:00` : v);
  if (Number.isNaN(d.getTime())) return v;
  return d.toLocaleDateString("en-GB", { year: "numeric", month: "short", day: "2-digit" });
}

export function fmtMonth(v: string): string {
  const d = new Date(`${v.slice(0, 10)}T00:00:00`);
  return d.toLocaleDateString("en-GB", { year: "2-digit", month: "short" });
}

