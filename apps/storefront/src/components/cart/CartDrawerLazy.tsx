"use client";

import { useOptionalToast } from "@technova/ui";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Link } from "../../i18n/navigation.ts";
import { subscribeAdds, type AddedState } from "../../lib/cart-drawer-bus.ts";
import { publishCart } from "../../lib/cart-summary.ts";
import { routes } from "../../lib/routes.ts";

const load = () => import("./CartDrawerHost.tsx").then((m) => m.CartDrawerHost);
type Host = Awaited<ReturnType<typeof load>>;

/** Signs of a shopper about to press a button: hover or tap, and keyboard focus. */
const SIGNS = ["pointerover", "focusin"] as const;

/** After this long a short message says that the item was added, and the drawer stays away. */
const LATE_MS = 2000;

/**
 * The cart drawer in a chunk of its own (issue 1098): no page needs it before an add, so the
 * browser fetches it when a button is first hovered, tapped or focused, ahead of the add's own round trip to the
 * server. This light part is always there and keeps the newest add, so none is lost meanwhile. When
 * the script fails or is late, or the shopper is typing somewhere else by then, a toast with "View
 * Cart" takes the drawer's place for that add: a late drawer would interrupt them.
 */
export function CartDrawerLazy({ freeOver }: { freeOver: number | null }) {
  const [Drawer, setDrawer] = useState<Host | null>(null);
  const [added, setAdded] = useState<AddedState | null>(null);
  const toast = useOptionalToast();
  const t = useTranslations("cart");
  // The effect runs once: a refresh of the page gives `t` a new identity, and starting again would
  // forget the add that is still waiting for the drawer.
  const say = useRef({ toast, t });
  say.current = { toast, t };
  useEffect(() => {
    let loaded = false;
    const fetchDrawer = () =>
      load().then((d) => {
        loaded = true;
        setDrawer(() => d);
      });
    // Buttons only: browsers also send a pointerover by themselves as a page paints.
    const onSign = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest("button"))) return;
      stop();
      fetchDrawer().catch(() => {}); // the add below tries again
    };
    const stop = () => SIGNS.forEach((s) => document.removeEventListener(s, onSign));
    SIGNS.forEach((s) => document.addEventListener(s, onSign, { passive: true }));
    // The form that added: Enter in its own quantity field is no typing somewhere else.
    let addedIn: EventTarget | null = null;
    const onSubmit = (e: Event) => (addedIn = e.target);
    document.addEventListener("submit", onSubmit, true);
    const typing = () => {
      const el = document.activeElement;
      return (
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.form !== addedIn
      );
    };
    let newest = 0;
    let dismiss: (() => void) | undefined;
    let drop: (() => void) | undefined;
    let late: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = subscribeAdds((next) => {
      // Refused: "added" may not stand beside the error, nor appear after it.
      if (!next) {
        drop?.();
        return dismiss?.();
      }
      // An answer that arrives out of order is ignored.
      if (next.at <= newest) return;
      newest = next.at;
      // The header counts the item at once: the drawer's script may be slow, or never come.
      publishCart(next.cart);
      dismiss?.();
      dismiss = undefined;
      clearTimeout(late);
      if (loaded) return setAdded(next);
      let told = false;
      drop = () => (told = true);
      const tell = () => {
        if (told || next.at !== newest) return;
        told = true;
        const { toast, t } = say.current;
        dismiss = toast?.({
          variant: "success",
          tone: "dark",
          message: t("added"),
          action: (close) => (
            <Link
              href={routes.cart}
              onClick={close}
              className="tap-target text-body font-semibold text-brand-highlight hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
            >
              {t("viewCart")}
            </Link>
          ),
        });
      };
      late = setTimeout(tell, LATE_MS);
      fetchDrawer().then(() => {
        if (typing()) tell();
        else if (!told && next.at === newest) setAdded(next);
        told = true;
      }, tell);
    });
    return () => {
      stop();
      unsubscribe();
      document.removeEventListener("submit", onSubmit, true);
      clearTimeout(late);
    };
  }, []);
  return Drawer && added ? <Drawer added={added} freeOver={freeOver} /> : null;
}
