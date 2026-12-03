"use client";

import { useEffect } from "react";

/**
 * Esc for the CSS hover/focus mega menu (issue 132): closes the open panel and returns focus to its
 * category link. The panel stays closed until the pointer leaves the item or focus moves to
 * another item. Everything else (links, opening) works without JS.
 */
export function MegaMenuEscape({ navId }: { navId: string }) {
  useEffect(() => {
    const nav = document.getElementById(navId);
    if (!nav) return;
    const items = [...nav.querySelectorAll<HTMLElement>("li[data-menu]")];
    const reopen = (li: HTMLElement) => li.removeAttribute("data-dismissed");

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const li = (e.target as HTMLElement).closest<HTMLElement>("li[data-menu]");
      if (!li) return;
      li.setAttribute("data-dismissed", "");
      li.querySelector<HTMLElement>("a")?.focus();
    };
    const onFocusIn = (e: FocusEvent) => {
      for (const li of items) if (!li.contains(e.target as Node)) reopen(li);
    };
    const leaves = items.map((li) => {
      const fn = () => reopen(li);
      li.addEventListener("mouseleave", fn);
      return () => li.removeEventListener("mouseleave", fn);
    });
    nav.addEventListener("keydown", onKey);
    nav.addEventListener("focusin", onFocusIn);
    return () => {
      nav.removeEventListener("keydown", onKey);
      nav.removeEventListener("focusin", onFocusIn);
      leaves.forEach((off) => off());
    };
  }, [navId]);
  return null;
}
