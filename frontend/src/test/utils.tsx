import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import { AIStoreProvider } from "../lib/aiStore";
import { ThemeProvider } from "../lib/theme";

export function renderWithProviders(ui: ReactElement, route = "/") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ThemeProvider>
        <AIStoreProvider>
          <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
        </AIStoreProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

type Route = { status?: number; body: unknown } | ((url: string, init?: RequestInit) => { status?: number; body: unknown });

/** Mocks fetch: keys are path prefixes after /api (longest match wins). */
export function mockApi(routes: Record<string, Route>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const path = url.replace(/^\/api/, "").split("?")[0];
    const key = Object.keys(routes).filter((k) => path === k || path.startsWith(k + "/")).sort((a, b) => b.length - a.length)[0];
    if (!key) return new Response(JSON.stringify({ detail: `unmocked ${path}` }), { status: 404 });
    const r = routes[key];
    const res = typeof r === "function" ? r(url, init) : r;
    return new Response(JSON.stringify(res.body), { status: res.status ?? 200, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}
