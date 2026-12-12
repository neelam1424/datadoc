import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";

/** AI provider status (available / demo / unavailable). The "Ask AI" UI lives in AskAI.tsx. */
export function useAIStatus() {
  return useQuery({ queryKey: ["ai-status"], queryFn: api.aiStatus, staleTime: 60_000 });
}
