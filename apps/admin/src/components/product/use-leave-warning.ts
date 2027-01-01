"use client";

import { useEffect } from "react";
import { PRODUCT } from "../../lib/messages.ts";

/**
 * While a card has unsaved changes:
 * - the browser's own "Leave site?" question (closing the tab, reloading, typing another
 *   address; browsers show their own text);
 * - our question before the admin itself leaves the page: a link (the rail, the products list),
 *   code that navigates (⌘K calls `confirmLeave` first), and the browser's Back button.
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
    // One guard for all dirty cards, so the question comes once.
    if (dirtyCards++ === 0) guard(true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (--dirtyCards === 0) guard(false);
    };
  }, [dirty]);
}

let dirtyCards = 0;

/** True when nothing is unsaved, or the person chose to leave anyway. */
export function confirmLeave(): boolean {
  return dirtyCards === 0 || window.confirm(PRODUCT.leave);
}

/** Marks the copy of this page's history entry that Back lands on first. */
const MARK = "__leaveGuard";

const isMarked = (state: unknown) => typeof state === "object" && state !== null && MARK in state;

function markEntry() {
  history.pushState({ ...(history.state ?? {}), [MARK]: true }, "", location.href);
}

function guard(on: boolean) {
  if (on) {
    // Capture, on document: before Next's Link handles the click on React's root.
    document.addEventListener("click", guardLink, true);
    // Back then only moves to this page's own entry, where we can ask. The copy stays after
    // the changes are saved: one more Back, and never a wrong question.
    if (!isMarked(history.state)) markEntry();
    window.addEventListener("popstate", guardBack);
  } else {
    document.removeEventListener("click", guardLink, true);
    window.removeEventListener("popstate", guardBack);
  }
}

function guardBack() {
  if (isMarked(history.state)) return;
  if (window.confirm(PRODUCT.leave)) {
    guard(false);
    history.back();
  } else {
    markEntry();
  }
}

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
