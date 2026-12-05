"use client";

import { useEffect } from "react";

type OpenMode = "hover" | "click";

/**
 * Accessible controller for the desktop category mega menu (F-07b 252:44870, #132, #878):
 * - Opens on pointer hover AND on click or Enter on a category trigger with a panel.
 * - Closes on Esc (returning focus to the trigger), scrim click, pointer leave (hover mode),
 *   or focus leaving the open item (no keyboard trap).
 * - Progressive enhancement: sets `data-enhanced` on mount; with JS off, CSS hover/focus-within
 *   still reveals the SSR panel and triggers remain plain category links.
 */
export function MegaMenuEscape({ navId, scrimId }: { navId: string; scrimId: string }) {
  useEffect(() => {
    const nav = document.getElementById(navId);
    if (!nav) return;
    const scrim = document.getElementById(scrimId);
    const items = [...nav.querySelectorAll<HTMLElement>("li[data-menu][data-has-panel]")];
    nav.setAttribute("data-enhanced", "");

    let active: HTMLElement | null = null;
    let mode: OpenMode | null = null;

    const triggerOf = (li: HTMLElement) =>
      li.querySelector<HTMLAnchorElement>("a[data-mega-trigger]");

    const syncScrim = (open: boolean) => {
      if (!scrim) return;
      if (open) scrim.setAttribute("data-open", "");
      else scrim.removeAttribute("data-open");
    };

    const closeAll = () => {
      for (const li of items) {
        li.removeAttribute("data-open");
        triggerOf(li)?.setAttribute("aria-expanded", "false");
      }
      active = null;
      mode = null;
      syncScrim(false);
    };

    const openItem = (li: HTMLElement, nextMode: OpenMode) => {
      if (active && active !== li) {
        active.removeAttribute("data-open");
        triggerOf(active)?.setAttribute("aria-expanded", "false");
      }
      li.removeAttribute("data-dismissed");
      li.setAttribute("data-open", "");
      triggerOf(li)?.setAttribute("aria-expanded", "true");
      active = li;
      mode = nextMode;
      syncScrim(true);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !active) return;
      const li = active;
      const trigger = triggerOf(li);
      closeAll();
      li.setAttribute("data-dismissed", "");
      trigger?.focus();
    };

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Node | null;
      for (const li of items) {
        if (!target || !li.contains(target)) li.removeAttribute("data-dismissed");
      }
      // Tabbing out of the open mega menu closes it cleanly (no keyboard trap).
      if (active && (!target || !active.contains(target))) {
        closeAll();
      }
    };

    const onScrimClick = () => {
      closeAll();
    };

    const cleanups: (() => void)[] = [];
    for (const li of items) {
      const trigger = triggerOf(li);

      const onEnter = () => {
        if (li.hasAttribute("data-dismissed")) return;
        // Hovering another category switches to it; hovering the already click-pinned item keeps click mode.
        if (active === li && mode === "click") return;
        openItem(li, "hover");
      };

      const onLeave = () => {
        li.removeAttribute("data-dismissed");
        if (active === li && mode === "hover") {
          const focused = document.activeElement;
          const panel = li.querySelector("[data-mega-panel]");
          if (!panel || !focused || !panel.contains(focused)) {
            closeAll();
          }
        }
      };

      const onTriggerClick = (e: MouseEvent) => {
        // Keep modified clicks (new tab / window) working as normal links.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        // If closed, dismissed, or only hover-opened (e.g. pointer moved onto trigger right before
        // click), pin it open. Clicking again while already click-pinned toggles closed.
        if (active === li && mode === "click") {
          closeAll();
          li.setAttribute("data-dismissed", "");
        } else {
          openItem(li, "click");
        }
      };

      li.addEventListener("mouseenter", onEnter);
      li.addEventListener("mouseleave", onLeave);
      trigger?.addEventListener("click", onTriggerClick);
      cleanups.push(() => {
        li.removeEventListener("mouseenter", onEnter);
        li.removeEventListener("mouseleave", onLeave);
        trigger?.removeEventListener("click", onTriggerClick);
      });
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    scrim?.addEventListener("click", onScrimClick);

    return () => {
      nav.removeAttribute("data-enhanced");
      closeAll();
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      scrim?.removeEventListener("click", onScrimClick);
      cleanups.forEach((off) => off());
    };
  }, [navId, scrimId]);

  return null;
}
