import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { AIResponse } from "./types";

/** Keeps AI explanations generated in this browser session so Reports can embed them. */
interface AIStore {
  items: AIResponse[];
  add: (r: AIResponse) => void;
  forContext: (type: string, id?: string | null) => AIResponse[];
  clear: () => void;
}

const KEY = "datadoc-ai-history";
const Ctx = createContext<AIStore | null>(null);

function load(): AIResponse[] {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as AIResponse[]) : [];
  } catch {
    return [];
  }
}

export function AIStoreProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<AIResponse[]>(load);

  const persist = (next: AIResponse[]) => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(next.slice(0, 30)));
    } catch {
      /* storage unavailable */
    }
  };

  const add = useCallback((r: AIResponse) => {
    setItems((prev) => {
      const next = [r, ...prev].slice(0, 30);
      persist(next);
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    setItems([]);
    persist([]);
  }, []);

  const forContext = useCallback(
    (type: string, id?: string | null) =>
      items.filter((i) => i.context_type === type && (id == null || String(i.context_id) === String(id))),
    [items],
  );

  const value = useMemo(() => ({ items, add, forContext, clear }), [items, add, forContext, clear]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAIStore(): AIStore {
  const v = useContext(Ctx);
  if (!v) throw new Error("AIStoreProvider missing");
  return v;
}
