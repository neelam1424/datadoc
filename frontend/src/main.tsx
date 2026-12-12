import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@xyflow/react/dist/style.css";
import "./index.css";
import { App } from "./App";
import { AIStoreProvider } from "./lib/aiStore";
import { ThemeProvider } from "./lib/theme";

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AIStoreProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </AIStoreProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </StrictMode>,
);
