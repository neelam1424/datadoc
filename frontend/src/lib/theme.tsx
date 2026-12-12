import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Theme = "light" | "dark";

/** Chart colors: the validated reference palette, with selected (not auto-flipped) dark steps. */
const CHART = {
  light: {
    surface: "#fcfcfb", grid: "#e7e6e2", axis: "#807f7a", ink: "#0b0b0b", ink2: "#52514e",
    series: ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"],
    good: "#0ca30c", warning: "#fab219", serious: "#ec835a", critical: "#d03b3b", band: "#2a78d6",
    neutral: "#a3a29c",
  },
  dark: {
    surface: "#1a1a19", grid: "#2f2e2b", axis: "#8f8e86", ink: "#f0efec", ink2: "#c3c2b7",
    series: ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181", "#008300", "#9085e9", "#e66767"],
    good: "#0ca30c", warning: "#fab219", serious: "#ec835a", critical: "#d03b3b", band: "#3987e5",
    neutral: "#6b6a64",
  },
} as const;

export type ChartColors = (typeof CHART)[Theme];

interface ThemeCtx { theme: Theme; toggle: () => void; chart: ChartColors }
const Ctx = createContext<ThemeCtx | null>(null);

function systemTheme(): Theme {
  try {
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

function initialTheme(): Theme {
  const attr = document.documentElement.getAttribute("data-theme");
  if (attr === "dark" || attr === "light") return attr;
  return "light";
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    if (!mq) return;
    const onChange = () => {
      if (!document.documentElement.getAttribute("data-theme")) setTheme(systemTheme());
    };
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const toggle = useCallback(() => {
    setTheme((t) => {
      const next: Theme = t === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      try {
        localStorage.setItem("datadoc-theme", next);
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  const value = useMemo(() => ({ theme, toggle, chart: CHART[theme] }), [theme, toggle]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeCtx {
  const v = useContext(Ctx);
  return v ?? { theme: "light", toggle: () => {}, chart: CHART.light };
}
