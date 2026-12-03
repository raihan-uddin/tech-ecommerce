"use client";

import { ButtonLink, type ButtonLinkProps } from "@technova/ui";
import { useEffect, useSyncExternalStore } from "react";

// Cart page (#758): while a line update or removal is still saving, Checkout is disabled, so the
// checkout never shows a cart older than the one that will be ordered. A browser-only counter:
// effects never run on the server, so server renders always see 0.

let saving = 0;
const listeners = new Set<() => void>();
const change = (delta: number) => {
  saving += delta;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Counts this cart line as saving while `busy` is true. */
export function useCartPending(busy: boolean) {
  useEffect(() => {
    if (!busy) return;
    change(1);
    return () => change(-1);
  }, [busy]);
}

/**
 * Checkout link that is disabled (no href, aria-disabled) while a cart line is saving, or when
 * the page passes `disabled` (a line that cannot be ordered).
 */
export function CheckoutLink(props: ButtonLinkProps) {
  const pending = useSyncExternalStore(
    subscribe,
    () => saving > 0,
    () => false,
  );
  return (
    <ButtonLink {...props} disabled={pending || props.disabled} aria-busy={pending || undefined} />
  );
}
