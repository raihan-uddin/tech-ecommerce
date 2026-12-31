"use client";

import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import { announceAdd } from "./cart-drawer-bus.ts";
import { getCartSummary, refreshCartSummary } from "./cart-summary.ts";
import { withOnce } from "./form-once.ts";

// Server actions from the browser that never replace the page with the error page (issue 1847):
// without an answer (no connection, a server that is restarting) the form says so and keeps what
// was typed; when the server does not know the action (the tab is older than the last deploy) the
// page loads again by itself, once, and says "please try again".

/**
 * "retry" = no answer. The tab is older than the shop: "stale" = a reload loses what was typed;
 * "staleShort" = it loses nothing. "added" and "cartChanged": no answer, but the cart shows it.
 */
export type ActionNotice = "retry" | "stale" | "staleShort" | "added" | "cartChanged";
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
 * For a page opened from a link in an email, which took the link's token out of the address: it
 * goes back in for the reload, or the page would say that the link is incomplete.
 */
export function reloadWithToken(form: FormData): boolean {
  const { pathname, search } = window.location;
  const address = pathname + search;
  window.history.replaceState(null, "", `${address}#token=${String(form.get("token"))}`);
  if (reloadOnce()) return true;
  window.history.replaceState(null, "", address);
  return false;
}

/**
 * Runs a server action. `failed` gives the answer when there is none. Its `lost` is undefined when
 * the action certainly did not run; else the change may have been made, and `lost` resolves once
 * the header's cart count is read again. `onStale` handles an action
 * that the server does not know (it certainly did not run) and returns true when the page goes.
 */
export async function settle<T>(
  call: () => Promise<T>,
  failed: (lost?: Promise<void>) => T | Promise<T>,
  onStale: () => boolean = reloadOnce,
): Promise<T> {
  try {
    return await call();
  } catch (err) {
    // A redirect is Next's to handle.
    unstable_rethrow(err);
    // The button stays busy until the new page is there.
    const notRun = unstable_isUnrecognizedActionError(err);
    if (notRun && onStale()) return new Promise<T>(() => {});
    console.warn("action failed", err);
    return failed(notRun ? undefined : refreshCartSummary());
  }
}

/**
 * A server action for `useActionState` (or `useKeptForm`), through `settle`. The server render
 * gets the action itself, so the form still posts without JavaScript.
 */
export function safeAction<S>(
  action: (prev: S, form: FormData) => Promise<S>,
  failed: (prev: S, lost?: Promise<void>) => S | Promise<S>,
  onStale?: (form: FormData) => boolean,
): (prev: S, form: FormData) => Promise<S> {
  if (typeof window === "undefined") return action;
  return (prev, form) =>
    settle(
      () => action(prev, form),
      (lost) => failed(prev, lost),
      onStale && (() => onStale(form)),
    );
}

/**
 * The answer to an add was lost on its way: it may be in the cart. Says what the count shows, in a
 * toast, and never "could not add" (a second press would add it twice). `quantity`: what the form
 * adds, when it is one line.
 */
async function lostAdd(lost: Promise<void>, before: number | undefined, quantity?: number) {
  await lost;
  const more = before === undefined ? 0 : (getCartSummary()?.count ?? 0) - before;
  announceAdd(null);
  notify(more <= 0 ? "retry" : more === quantity ? "added" : "cartChanged");
  return { status: "idle", lost: Date.now() } as const;
}

/** `settle` for an action that adds to the cart. */
export function settleAdd<S>(call: () => Promise<S>, quantity?: number): Promise<S> {
  const before = getCartSummary()?.count;
  return settle<S>(
    call,
    async (lost) =>
      (lost ? await lostAdd(lost, before, quantity) : { status: "error" }) as unknown as S,
  );
}

/** `safeAction` for a form that adds to the cart. Every press has its own id (issue 2083). */
export function safeAdd<S>(
  action: (prev: S, form: FormData) => Promise<S>,
): (prev: S, form: FormData) => Promise<S> {
  if (typeof window === "undefined") return action;
  return (prev, form) =>
    settleAdd(
      () => action(prev, withOnce(form)),
      form.getAll("variant_id").length > 1 ? undefined : Number(form.get("quantity") ?? 1),
    );
}
