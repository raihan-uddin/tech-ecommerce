"use client";

import { useEffect } from "react";

/** The pointer rests this long on a category before its panel opens: crossing the bar opens nothing. */
const OPEN_DELAY = 120;
/** Grace before a hover-opened panel closes: covers the strip between the trigger and the panel. */
const CLOSE_DELAY = 150;

/**
 * Disclosure controller for the desktop category mega menu (F-07b 252:44870, issues 132 and 878).
 * Each trigger is a button with aria-expanded; its panel is a named group of links.
 * - Pointer: hover opens after a short delay and leaving the trigger and panel closes; a click
 *   keeps the panel open until the next click, Esc or a click on the scrim.
 * - Keyboard: Enter or Space toggle (the button's click), Tab walks into the panel in DOM order,
 *   Esc closes and returns focus to the trigger, and focus leaving the item closes it.
 * - One panel at a time. Without JS (no `data-enhanced`) CSS hover and focus-within show the panel.
 */
export function MegaMenuEscape({ navId, scrimId }: { navId: string; scrimId: string }) {
  useEffect(() => {
    const nav = document.getElementById(navId);
    if (!nav) return;
    const scrim = document.getElementById(scrimId);
    const items = [...nav.querySelectorAll<HTMLElement>("li[data-has-panel]")];
    const triggerOf = (li: HTMLElement) => li.querySelector<HTMLElement>("[data-mega-trigger]");
    nav.setAttribute("data-enhanced", "");

    let active: HTMLElement | null = null;
    /** Opened by a click or a key press: stays open when the pointer leaves. */
    let pinned = false;
    let timer: number | undefined;

    const set = (li: HTMLElement, open: boolean) => {
      li.toggleAttribute("data-open", open);
      triggerOf(li)?.setAttribute("aria-expanded", String(open));
    };
    const close = () => {
      window.clearTimeout(timer);
      if (active) set(active, false);
      active = null;
      pinned = false;
      scrim?.removeAttribute("data-open");
    };
    const open = (li: HTMLElement, pin: boolean) => {
      window.clearTimeout(timer);
      if (active && active !== li) set(active, false);
      set(li, true);
      active = li;
      pinned = pin;
      scrim?.setAttribute("data-open", "");
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !active) return;
      const li = active;
      close();
      // Focus goes back to the trigger unless the shopper is typing somewhere else (the search).
      const focused = document.activeElement;
      if (!focused || focused === document.body || li.contains(focused)) triggerOf(li)?.focus();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (active && !active.contains(e.target as Node)) close();
    };

    const offs = items.map((li) => {
      const trigger = triggerOf(li);
      const onEnter = () => {
        window.clearTimeout(timer);
        if (active !== li) timer = window.setTimeout(() => open(li, false), OPEN_DELAY);
      };
      const onLeave = () => {
        window.clearTimeout(timer);
        if (active === li && !pinned) timer = window.setTimeout(close, CLOSE_DELAY);
      };
      // A click on a panel that hover has just opened keeps it open; the next click closes it.
      const onClick = () => (active === li && pinned ? close() : open(li, true));
      li.addEventListener("mouseenter", onEnter);
      li.addEventListener("mouseleave", onLeave);
      trigger?.addEventListener("click", onClick);
      return () => {
        li.removeEventListener("mouseenter", onEnter);
        li.removeEventListener("mouseleave", onLeave);
        trigger?.removeEventListener("click", onClick);
      };
    });

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    scrim?.addEventListener("click", close);

    return () => {
      close();
      nav.removeAttribute("data-enhanced");
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
      scrim?.removeEventListener("click", close);
      offs.forEach((off) => off());
    };
  }, [navId, scrimId]);

  return null;
}
