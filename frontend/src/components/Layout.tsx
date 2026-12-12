import { useQuery } from "@tanstack/react-query";
import { BarChart3, FlaskConical, LayoutDashboard, Lock, Menu, Moon, Microscope, Sun, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import { useTheme } from "../lib/theme";
import { cx } from "./ui";

export const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard },
  { to: "/investigations", label: "Investigations", icon: Microscope },
  { to: "/demo-lab", label: "Demo Lab", icon: FlaskConical },
  { to: "/analytics", label: "Business Analytics (Beta)", icon: BarChart3 },
];

function Brand() {
  return (
    <div className="flex items-center gap-2.5 px-2">
      <svg viewBox="0 0 32 32" className="h-8 w-8" aria-hidden>
        <rect width="32" height="32" rx="7" className="fill-accent" />
        <path d="M7 17h4l2.5-6 5 12 2.5-6h4" fill="none" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="leading-tight">
        <div className="text-sm font-semibold tracking-tight">DataDoc</div>
        <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-ink-3">Data Autopsy</div>
      </div>
    </div>
  );
}

function HealthPill() {
  const h = useQuery({ queryKey: ["health"], queryFn: api.health, refetchInterval: 60_000, retry: 0 });
  const ok = h.data?.status === "healthy";
  return (
    <div className="flex items-center gap-1.5 px-2.5 text-[11px] text-ink-3" title={ok && h.data?.read_only_session ? "Read-only session enforced" : undefined}>
      <span className={cx("h-1.5 w-1.5 rounded-full", h.isLoading ? "bg-ink-3" : ok ? "bg-good" : "bg-critical")} aria-hidden />
      {h.isLoading ? "Connecting…" : ok ? <>PostgreSQL · read-only <Lock className="h-3 w-3" aria-hidden /></> : "Database unavailable"}
    </div>
  );
}

export function Layout({ children }: { children: ReactNode }) {
  const { theme, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  const current = NAV.find((n) => (n.to === "/" ? loc.pathname === "/" : loc.pathname.startsWith(n.to)));

  const nav = (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {NAV.map(({ to, label, icon: Icon }) => (
        <NavLink key={to} to={to} end={to === "/"} onClick={() => setOpen(false)}
          className={({ isActive }) => cx(
            "focus-ring flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition",
            isActive ? "bg-accent/10 font-medium text-accent" : "text-ink-2 hover:bg-line/50 hover:text-ink",
          )}>
          <Icon className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1 whitespace-nowrap">{label}</span>
        </NavLink>
      ))}
    </nav>
  );

  return (
    <div className="flex min-h-full">
      <aside className="sticky top-0 hidden h-screen w-56 shrink-0 flex-col gap-6 border-r border-line bg-surface px-3 py-4 lg:flex">
        <Brand />
        {nav}
        <div className="mt-auto space-y-2">
          <HealthPill />
          <button onClick={toggle} className="focus-ring flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-xs text-ink-2 hover:bg-line/50">
            {theme === "dark" ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
            {theme === "dark" ? "Light theme" : "Dark theme"}
          </button>
        </div>
      </aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button className="absolute inset-0 bg-black/30" onClick={() => setOpen(false)} aria-label="Close menu" />
          <div className="relative flex h-full w-64 flex-col gap-6 bg-surface px-3 py-4">
            <div className="flex items-center justify-between"><Brand />
              <button onClick={() => setOpen(false)} className="focus-ring rounded p-1" aria-label="Close menu"><X className="h-4 w-4" /></button>
            </div>
            {nav}
            <div className="mt-auto"><HealthPill /></div>
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-line bg-surface/90 px-4 py-2.5 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(true)} className="focus-ring rounded p-1" aria-label="Open menu"><Menu className="h-5 w-5" /></button>
          <span className="text-sm font-semibold">{current?.label ?? "DataDoc"}</span>
          <button onClick={toggle} className="focus-ring rounded p-1" aria-label="Toggle theme">
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </header>
        <main className="mx-auto w-full max-w-[1240px] flex-1 px-4 py-6 sm:px-6 lg:px-10 lg:py-10">{children}</main>
      </div>
    </div>
  );
}
