"use client";

import { useEffect } from "react";

/**
 * The browser's own "Leave site?" question while a card has unsaved changes (closing the tab,
 * reloading, typing another address). Browsers show their own text, not ours.
 */
export function useLeaveWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      // Older Chromium asks only when returnValue is set.
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
}
