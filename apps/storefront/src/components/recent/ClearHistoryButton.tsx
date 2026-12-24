"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { clearRecentCookie } from "../../lib/recently-viewed.ts";

/**
 * "Clear history" on /recently-viewed (issue 1070): expires `tn_recent` and renders the page
 * again, which then shows its empty state. `label` is the full accessible name.
 */
export function ClearHistoryButton({ text, label }: { text: string; label: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      aria-label={label}
      data-testid="clear-history"
      disabled={pending}
      className="tap-target shrink-0 rounded-xs text-body font-semibold text-brand-primary-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring disabled:opacity-60"
      onClick={() => {
        document.cookie = clearRecentCookie(window.location.protocol === "https:");
        startTransition(() => router.refresh());
      }}
    >
      {text}
    </button>
  );
}
