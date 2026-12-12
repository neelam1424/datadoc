import { Bot, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AIResponse, ChatTurn } from "../lib/types";
import { InlineAI } from "./InlineAI";
import { Button } from "./ui";

/** A single "Ask AI" button. The AI answer appears in a side drawer only after it is clicked. */
export function AskAI({ label = "Ask AI for Suggestions", title, explain, onResult, variant = "primary" }: {
  label?: string; title: string; variant?: "primary" | "secondary";
  explain: (question: string | undefined, history: ChatTurn[]) => Promise<AIResponse>;
  onResult?: (r: AIResponse) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} onClick={() => setOpen(true)}><Sparkles className="h-3.5 w-3.5" aria-hidden />{label}</Button>
      {open && <Drawer title={title} onClose={() => setOpen(false)} explain={explain} onResult={onResult} />}
    </>
  );
}

function Drawer({ title, onClose, explain, onResult }: {
  title: string; onClose: () => void; onResult?: (r: AIResponse) => void;
  explain: (question: string | undefined, history: ChatTurn[]) => Promise<AIResponse>;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="AI Data Doctor">
      <button className="absolute inset-0 bg-black/25" aria-label="Close" tabIndex={-1} onClick={onClose} />
      <div className="relative flex h-full w-full max-w-xl flex-col border-l border-line bg-surface shadow-xl">
        <header className="flex items-center gap-2 border-b border-line px-4 py-3">
          <Bot className="h-5 w-5 text-accent" aria-hidden />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">AI Data Doctor</h2>
            <p className="truncate text-[11px] text-ink-3">{title} · reads stored evidence only, cannot run SQL</p>
          </div>
          <button ref={closeRef} onClick={onClose} className="focus-ring rounded-md p-1 hover:bg-line/50" aria-label="Close panel"><X className="h-4 w-4" /></button>
        </header>
        <div className="flex-1 overflow-y-auto p-4">
          <InlineAI autoStart buttonLabel="Explain" explain={explain} onResult={onResult} />
        </div>
      </div>
    </div>
  );
}
