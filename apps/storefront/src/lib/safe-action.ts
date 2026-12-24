"use client";

import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { refreshCartSummary } from "./cart-summary.ts";

// Server actions from the browser that never replace the page with the error page (issue 1847):
// without an answer (no connection, a server that is restarting) the form says so and keeps what
// was typed; when the server does not know the action (the tab is older than the last deploy) the
// page loads again by itself, once, and says "please tap again".

/** "retry" = no answer; "stale" = the tab is older than the shop, and something was typed. */
export type ActionNotice = "retry" | "stale";
export const ACTION_NOTICE = "tn-action-notice";
export function notify(kind: ActionNotice): void {
  window.dispatchEvent(new CustomEvent(ACTION_NOTICE, { detail: kind }));
}

const RELOADED_AT = "tn-reloaded-at";
const RELOADED = "tn-reloaded";
/** A second unknown action this soon is not cured by loading the page again. */
const AGAIN_MS = 5 * 60_000;

/** Loads the page again, at most once in five minutes per tab. False = it did not. */
export function reloadOnce(): boolean {
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED_AT)) < AGAIN_MS) return false;
    sessionStorage.setItem(RELOADED_AT, String(Date.now()));
    sessionStorage.setItem(RELOADED, "1");
  } catch {
    // Without storage nothing could stop an endless reload.
    return false;
  }
  window.location.reload();
  return true;
}

/** True once after `reloadOnce`: the page says why it loaded again. */
export function wasReloaded(): boolean {
  try {
    const yes = sessionStorage.getItem(RELOADED) === "1";
    sessionStorage.removeItem(RELOADED);
    return yes;
  } catch {
    return false;
  }
}

/** For a form somebody typed in: the page stays, and offers the reload. */
export const keepTyped = () => {
  notify("stale");
  return false;
};

/**
 * Runs a server action. `failed` gives the answer when there is none. `onStale` handles an action
 * that the server does not know (it certainly did not run) and returns true when the page goes.
 */
export async function settle<T>(
  call: () => Promise<T>,
  failed: () => T,
  onStale: () => boolean = reloadOnce,
): Promise<T> {
  try {
    return await call();
  } catch (err) {
    // A redirect is Next's to handle.
    unstable_rethrow(err);
    // The button stays busy until the new page is there.
    if (unstable_isUnrecognizedActionError(err) && onStale()) return new Promise<T>(() => {});
    console.warn("action failed", err);
    // The answer may have been lost after the change was made: the header's count tells.
    void refreshCartSummary();
    return failed();
  }
}

/**
 * A server action for `useActionState` (or `useKeptForm`), through `settle`. The server render
 * gets the action itself, so the form still posts without JavaScript.
 */
export function safeAction<S>(
  action: (prev: S, form: FormData) => Promise<S>,
  failed: (prev: S) => S,
  onStale?: (form: FormData) => boolean,
): (prev: S, form: FormData) => Promise<S> {
  if (typeof window === "undefined") return action;
  return (prev, form) =>
    settle(
      () => action(prev, form),
      () => failed(prev),
      onStale && (() => onStale(form)),
    );
}
