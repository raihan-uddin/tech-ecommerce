"use client";

import { useContext, useEffect } from "react";
import { PRODUCT } from "../../lib/messages.ts";
import { CardScope, ProductContext } from "./context.ts";

/**
 * While a card has unsaved changes:
 * - the browser's own "Leave site?" question (closing the tab, reloading, typing another
 *   address, a link to another document; browsers show their own text);
 * - our question before the admin itself leaves the page: a link (the rail, the products list),
 *   code that navigates (⌘K calls `confirmLeave` first), and the browser's Back and Forward,
 *   also several steps at once (the Navigation API's `navigate` event where the browser has it;
 *   else a marked copy of this page's history entry, which only covers one step back).
 * A link or an anchor to this same page (the "Photos" step of a new product) asks nothing.
 * One question per leave: after a yes, the browser's own question is skipped for that leave.
 */
export function useLeaveWarning(dirty: boolean) {
  // The screen knows which cards have unsaved changes: a "Load again" elsewhere leaves them be.
  const scope = useContext(CardScope);
  const mark = useContext(ProductContext)?.markDirty;
  useEffect(() => {
    if (!dirty || !scope || !mark) return;
    mark(scope, true);
    return () => mark(scope, false);
  }, [dirty, scope, mark]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      // The person already said yes to our question for this leave.
      if (leaving) return;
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
/** A yes to our question, for the leave that follows; cleared if the page is still here. */
let leaving = false;

function ask(): boolean {
  const yes = window.confirm(PRODUCT.leave);
  if (yes) {
    leaving = true;
    setTimeout(() => (leaving = false), 2000);
  }
  return yes;
}

/** True when nothing is unsaved, or the person chose to leave anyway. */
export function confirmLeave(): boolean {
  return dirtyCards === 0 || ask();
}

/** The Navigation API, where the browser has it (typed here: not in every TS dom lib yet). */
type NavigateEvent = Event & {
  navigationType: "push" | "replace" | "reload" | "traverse";
  hashChange: boolean;
  cancelable: boolean;
  destination: { url: string };
};
const navigation = () => (window as unknown as { navigation?: EventTarget }).navigation;

/** Marks the copy of this page's history entry that Back lands on first (no Navigation API). */
const MARK = "__leaveGuard";
const isMarked = (state: unknown) => typeof state === "object" && state !== null && MARK in state;
function markEntry() {
  history.pushState({ ...(history.state ?? {}), [MARK]: true }, "", location.href);
}
let guarded = { path: "", hash: "" };

function guard(on: boolean) {
  const nav = navigation();
  if (on) {
    // Capture, on document: before Next's Link handles the click on React's root.
    document.addEventListener("click", guardLink, true);
    if (nav) nav.addEventListener("navigate", guardTraverse);
    else {
      guarded = { path: location.pathname, hash: location.hash };
      if (!isMarked(history.state)) markEntry();
      window.addEventListener("popstate", guardBack);
    }
  } else {
    document.removeEventListener("click", guardLink, true);
    nav?.removeEventListener("navigate", guardTraverse);
    window.removeEventListener("popstate", guardBack);
  }
}

/** Back, Forward, or several steps at once, to another page. */
function guardTraverse(event: Event) {
  const e = event as NavigateEvent;
  if (e.navigationType !== "traverse" || e.hashChange) return;
  const to = new URL(e.destination.url);
  if (to.origin === location.origin && to.pathname === location.pathname) return;
  // Another document cannot be stopped here: the browser asks (beforeunload).
  if (!e.cancelable) return;
  if (!ask()) e.preventDefault();
}

/** Without the Navigation API: Back took us off the marked copy. */
function guardBack() {
  if (isMarked(history.state)) return;
  // Only the anchor differs (an entry of this same page): nothing is left.
  if (location.pathname === guarded.path && location.hash !== guarded.hash) {
    markEntry();
    return;
  }
  if (ask()) {
    guard(false);
    history.back();
    // Nothing to go back to (a new tab): still here, so guard again.
    setTimeout(() => {
      if (dirtyCards > 0 && location.pathname === guarded.path) guard(true);
    }, 500);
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
  // Another site is left through beforeunload; this same page (an anchor, a step) leaves nothing.
  if (to.origin !== location.origin) return;
  if (to.pathname === location.pathname) return;
  if (!ask()) {
    event.preventDefault();
    event.stopPropagation();
  }
}
