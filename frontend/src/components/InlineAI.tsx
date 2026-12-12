import { useMutation } from "@tanstack/react-query";
import { Bot, Loader2, Lock, Send, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AIResponse, ChatTurn } from "../lib/types";
import { AIExplanation } from "./AIExplanation";
import { useAIStatus } from "./ExplainButton";
import { Button, ErrorState, Notice } from "./ui";

const FOLLOW_UPS = [
  "Which hypotheses were supported, and which were not?",
  "How could this affect business reporting?",
  "What should a data engineer check next?",
  "What precautions should be taken before fixing it?",
];

/**
 * Embedded AI Data Doctor. The caller supplies how to ask (which endpoint and context);
 * the server loads the evidence itself, and the model has no tools and cannot run SQL.
 */
export function InlineAI({ explain, buttonLabel, onResult, autoStart }: {
  explain: (question: string | undefined, history: ChatTurn[]) => Promise<AIResponse>;
  buttonLabel: string;
  onResult?: (r: AIResponse) => void;
  /** Ask immediately (used when the user already clicked an "Ask AI" button). */
  autoStart?: boolean;
}) {
  const status = useAIStatus();
  const [turns, setTurns] = useState<{ question: string | null; response: AIResponse }[]>([]);
  const [input, setInput] = useState("");

  const history: ChatTurn[] = turns.flatMap((t) => [
    ...(t.question ? [{ role: "user" as const, content: t.question }] : []),
    { role: "assistant" as const, content: `${t.response.analysis.answer}\n\nSummary: ${t.response.analysis.issue_summary}` },
  ]);

  const m = useMutation({
    mutationFn: (q: string | null) => explain(q ?? undefined, history),
    onSuccess: (r, q) => { setTurns((prev) => [...prev, { question: q, response: r }]); setInput(""); onResult?.(r); },
  });

  const available = status.data?.available;
  const ask = (q: string | null) => { if (!m.isPending) m.mutate(q?.trim() || null); };
  const started = useRef(false);
  useEffect(() => {
    if (autoStart && available && !started.current) { started.current = true; m.mutate(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, available]);

  return (
    <div className="space-y-4">
      {status.isLoading ? null : !available ? (
        <Notice tone="warning" title="AI explanations unavailable">
          {status.data?.message ?? "The AI provider is not configured."} Add <code>ANTHROPIC_API_KEY</code> to <code>backend/.env</code>, or set{" "}
          <code>AI_PROVIDER=demo</code> for a clearly labelled demonstration mode. All database findings above remain available.
        </Notice>
      ) : (
        <>
          {status.data?.mode === "demo" && <Notice tone="ai" title="Demonstration mode">Answers are a fixed digest of the stored evidence. No AI model is called.</Notice>}
          {!turns.length && autoStart && m.isPending && (
            <p className="flex items-center gap-2 text-xs text-ink-2" role="status"><Loader2 className="h-4 w-4 animate-spin text-accent" />Reading stored evidence…</p>
          )}
          {!turns.length && !autoStart && (
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" onClick={() => ask(null)} disabled={m.isPending}>
                {m.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />}
                {m.isPending ? "Analysing…" : buttonLabel}
              </Button>
              <span className="flex items-center gap-1.5 text-[11px] text-ink-3"><Lock className="h-3 w-3" aria-hidden />Reads stored evidence only. Cannot run SQL or change data.</span>
            </div>
          )}
          {turns.map((t, i) => (
            <div key={i} className="space-y-2">
              {t.question && <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-tr-sm bg-accent px-3 py-2 text-sm text-white">{t.question}</p>}
              <div className="flex gap-2">
                <Bot className="mt-1 h-5 w-5 shrink-0 text-accent" aria-hidden />
                <div className="min-w-0 flex-1 rounded-xl border border-line bg-raised p-3"><AIExplanation response={t.response} showAnswer={!!t.question} /></div>
              </div>
            </div>
          ))}
          {m.isPending && turns.length > 0 && (
            <p className="flex items-center gap-2 text-xs text-ink-2" role="status"><Loader2 className="h-4 w-4 animate-spin text-accent" />Reading stored evidence…</p>
          )}
          {m.isError && <ErrorState error={m.error} />}
          {turns.length > 0 && (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {FOLLOW_UPS.map((s) => (
                  <button key={s} onClick={() => ask(s)} disabled={m.isPending}
                    className="focus-ring rounded-full border border-line bg-raised px-2.5 py-1 text-[11px] text-ink-2 hover:border-accent/40 hover:text-ink disabled:opacity-50">{s}</button>
                ))}
              </div>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (input.trim()) ask(input); }}>
                <label htmlFor="ai-follow-up" className="sr-only">Ask a follow-up question</label>
                <input id="ai-follow-up" value={input} onChange={(e) => setInput(e.target.value)} maxLength={2000} placeholder="Ask a follow-up question…"
                  className="focus-ring h-9 min-w-0 flex-1 rounded-md border border-line bg-raised px-3 text-sm placeholder:text-ink-3" />
                <Button type="submit" variant="primary" disabled={m.isPending || !input.trim()}><Send className="h-3.5 w-3.5" aria-hidden />Ask</Button>
              </form>
            </div>
          )}
        </>
      )}
    </div>
  );
}
