"use client";

import { useEffect } from "react";
import { PRODUCT } from "../../lib/messages.ts";

/**
 * While a card has unsaved changes: the browser's own "Leave site?" question (closing the tab,
 * reloading, typing another address; browsers show their own text), and our question before a
 * link inside the admin leaves the page (the rail, the products list, ⌘K's links).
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
    // One link listener for all dirty cards, so the question comes once per click. Capture, on
    // document: before Next's Link handles the click on React's root.
    if (dirtyCards++ === 0) document.addEventListener("click", guardLink, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (--dirtyCards === 0) document.removeEventListener("click", guardLink, true);
    };
  }, [dirty]);
}

let dirtyCards = 0;

function guardLink(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = (event.target as Element | null)?.closest?.("a[href]");
  if (!(link instanceof HTMLAnchorElement)) return;
  if (link.target && link.target !== "_self") return;
  const to = new URL(link.href, location.href);
  // Another site is left through beforeunload; an anchor on this page leaves nothing.
  if (to.origin !== location.origin) return;
  if (to.pathname === location.pathname && to.search === location.search) return;
  if (!window.confirm(PRODUCT.leave)) {
    event.preventDefault();
    event.stopPropagation();
  }
}
