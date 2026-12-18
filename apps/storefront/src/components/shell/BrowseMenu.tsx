"use client";

import { useEffect } from "react";

/**
 * Disclosure controller for the "Browse categories" vertical mega menu (header V1, Figma 12:3164,
 * issue 363). The button toggles the panel (`data-open` on the nav, `aria-expanded` on the
 * button); Esc, a click on the scrim or outside, and focus leaving the menu close it, and Esc
 * returns focus to the button. Inside the panel the category list is plain links: hovering or
 * focusing one shows its sub-categories beside it (CSS), and Tab walks from a category into its
 * links, then on to the next category. Without JS (no `data-enhanced`) CSS hover and
 * focus-within open the panel.
 */
export function BrowseMenu({ navId, scrimId }: { navId: string; scrimId: string }) {
  useEffect(() => {
    const nav = document.getElementById(navId);
    const button = nav?.querySelector<HTMLButtonElement>("[data-browse-trigger]");
    if (!nav || !button) return;
    const scrim = document.getElementById(scrimId);
    nav.setAttribute("data-enhanced", "");
    // The server sends no state (without JS, hover and focus open the panel); from here it is
    // a real disclosure.
    button.setAttribute("aria-expanded", "false");

    const set = (open: boolean) => {
      nav.toggleAttribute("data-open", open);
      button.setAttribute("aria-expanded", String(open));
      scrim?.toggleAttribute("data-open", open);
    };
    const isOpen = () => nav.hasAttribute("data-open");
    const onClick = () => set(!isOpen());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !isOpen()) return;
      set(false);
      const focused = document.activeElement;
      if (!focused || focused === document.body || nav.contains(focused)) button.focus();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (isOpen() && !nav.contains(e.target as Node)) set(false);
    };
    const onPointerDown = (e: PointerEvent) => {
      if (isOpen() && !nav.contains(e.target as Node)) set(false);
    };

    button.addEventListener("click", onClick);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      set(false);
      nav.removeAttribute("data-enhanced");
      button.removeAttribute("aria-expanded");
      button.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [navId, scrimId]);

  return null;
}
