"use client";

import { useEffect } from "react";

/**
 * Takes a one-time query parameter out of the address bar once the page has shown what it
 * stands for (`?invoice=failed`), so a reload, a bookmark or a shared link does not say it again.
 */
export function DropQueryParam({ name }: { name: string }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(name)) return;
    url.searchParams.delete(name);
    const clean = url.pathname + url.search + url.hash;
    window.history.replaceState(window.history.state, "", clean);
    // Next's router keeps the address it started with and writes it back on its next update (a
    // `refresh()`). It learns the new one only from its own patched replaceState (null state),
    // which is in place once this commit's effects have run.
    queueMicrotask(() => window.history.replaceState(null, "", clean));
  }, [name]);
  return null;
}
