"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@technova/ui";
import { useState, type ReactNode } from "react";
import { SHELL } from "../lib/messages.ts";

export function Providers({ children }: { children: ReactNode }) {
  // An answer of the API is final: the screen shows its state, with Retry where it helps
  // (components/screen-state.tsx), instead of asking again three times in the background.
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <ToastProvider regionLabel={SHELL.toast.region} closeLabel={SHELL.toast.close}>
        {children}
      </ToastProvider>
    </QueryClientProvider>
  );
}
