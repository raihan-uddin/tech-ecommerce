"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import { usePathname } from "../../i18n/navigation.ts";
import { clearEndedSession } from "../../lib/actions/auth.ts";
import { clearRecentSearches } from "../../lib/recent-searches.ts";
import { SIGNED_IN_COOKIE } from "../../lib/signed-in.ts";

const CHANGED = "tn-signed-in";
const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGED, onChange);
  return () => window.removeEventListener(CHANGED, onChange);
};
const signedIn = () => document.cookie.split("; ").includes(`${SIGNED_IN_COOKIE}=1`);

/**
 * Shows `yes` to a signed-in customer and `no` to everyone else (issue 788). The server always
 * renders `no`, so cached pages are identical for every visitor; the flag cookie is read after
 * hydration and again on every navigation (sign-in and sign-out both redirect).
 */
export function SignedIn({ yes, no }: { yes: ReactNode; no: ReactNode }) {
  usePathname();
  return useSyncExternalStore(subscribe, signedIn, () => false) ? yes : no;
}

/**
 * On the login page: whoever sees it has no valid session (a signed-in customer is redirected),
 * so a flag left by an ended or rejected session is dropped. `ended`: the session cookie is still
 * there but the backend refused it, so the server drops it with the customer's order and cart.
 */
export function ClearSignedIn({ ended }: { ended: boolean }) {
  useEffect(() => {
    // Best effort: the next visit to this page tries again.
    if (!ended) return;
    clearRecentSearches();
    clearEndedSession().catch(() => {});
  }, [ended]);
  useEffect(() => {
    if (!signedIn()) return;
    document.cookie = `${SIGNED_IN_COOKIE}=; Max-Age=0; Path=/`;
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  return null;
}
