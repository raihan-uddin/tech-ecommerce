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
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [name]);
  return null;
}
