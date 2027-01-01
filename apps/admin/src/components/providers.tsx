"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ToastProvider } from "@technova/ui";
import { useState, type ReactNode } from "react";
import { SHELL } from "../lib/messages.ts";

export function Providers({ children }: { children: ReactNode }) {
  // An answer of the API is final: the screen shows its state, with Retry where it helps
  // (components/screen-state.tsx), instead of asking again three times in the background.
  // A save without a connection fails at once and says so, instead of waiting and then being sent
  // by itself when nobody looks (issue 2446).
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { networkMode: "always" } },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <ToastProvider regionLabel={SHELL.toast.region} closeLabel={SHELL.toast.close}>
        {children}
      </ToastProvider>
    </QueryClientProvider>
  );
}
