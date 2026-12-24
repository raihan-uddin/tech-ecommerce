"use client";

import { useEffect, useState } from "react";
import { subscribeAdds, type AddedState } from "../../lib/cart-drawer-bus.ts";
import { publishCart } from "../../lib/cart-summary.ts";

const load = () => import("./CartDrawerHost.tsx").then((m) => m.CartDrawerHost);
type Host = Awaited<ReturnType<typeof load>>;

/** Signs of a shopper about to press a button: hover or tap, and keyboard focus. */
const SIGNS = ["pointerover", "focusin"] as const;

/**
 * The cart drawer in a chunk of its own (issue 1098): no page needs it before an add, so the
 * browser fetches it when a button is first hovered, tapped or focused, ahead of the add's own round trip to the
 * server. This light part is always there and keeps the newest add, so none is lost meanwhile.
 */
export function CartDrawerLazy({ freeOver }: { freeOver: number | null }) {
  const [Drawer, setDrawer] = useState<Host | null>(null);
  const [added, setAdded] = useState<AddedState | null>(null);
  useEffect(() => {
    const fetchDrawer = () => load().then((d) => setDrawer(() => d));
    // Buttons only: browsers also send a pointerover by themselves as a page paints.
    const onSign = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest("button"))) return;
      stop();
      fetchDrawer().catch(() => {}); // the add below tries again
    };
    const stop = () => SIGNS.forEach((s) => document.removeEventListener(s, onSign));
    SIGNS.forEach((s) => document.addEventListener(s, onSign, { passive: true }));
    const unsubscribe = subscribeAdds((next) => {
      // An answer that arrives out of order is ignored.
      setAdded((shown) => (shown && shown.at >= next.at ? shown : next));
      // Without the drawer (connection lost) the header still counts the item.
      fetchDrawer().catch(() => publishCart(next.cart));
    });
    return () => {
      stop();
      unsubscribe();
    };
  }, []);
  return Drawer && added ? <Drawer added={added} freeOver={freeOver} /> : null;
}
