"use client";

import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href], area[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Open dialogs, innermost last. Only the top one handles Esc and Tab. */
const stack: symbol[] = [];
let scrollLocks = 0;
let savedOverflow = "";

/**
 * Shared behaviour of Modal and Drawer (WAI-ARIA dialog pattern), safe for
 * nested dialogs:
 * - focus moves in on open (initialFocus, else first focusable, else panel);
 * - Tab / Shift+Tab stay inside the top dialog; focus that escaped is pulled back;
 * - Esc closes only the top dialog;
 * - everything else in <body> is `inert` while the dialog is open;
 * - page scroll is locked once and restored when the last dialog closes;
 * - focus returns to the opener on close.
 */
export function useDialog(
  open: boolean,
  onClose: () => void,
  panel: RefObject<HTMLElement | null>,
  root: RefObject<HTMLElement | null>,
  initialFocus?: RefObject<HTMLElement | null>,
) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const id = Symbol("dialog");
    stack.push(id);
    const isTop = () => stack[stack.length - 1] === id;
    const opener = document.activeElement as HTMLElement | null;
    const el = panel.current;
    const focusables = () => (el ? [...el.querySelectorAll<HTMLElement>(FOCUSABLE)] : []);
    (initialFocus?.current ?? focusables()[0] ?? el)?.focus();

    // inert everything else in <body> that is not inert yet (nested dialogs
    // make their parent dialog inert and give it back on close)
    const madeInert: Element[] = [];
    for (const child of document.body.children) {
      if (
        child === root.current ||
        child.hasAttribute("inert") ||
        child.hasAttribute("data-toast-region")
      ) {
        continue;
      }
      child.setAttribute("inert", "");
      madeInert.push(child);
    }

    const onKey = (e: KeyboardEvent) => {
      if (!isTop()) return;
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !el) return;
      const items = focusables();
      if (!items.length) {
        e.preventDefault();
        el.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (!active || !el.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (active === first || active === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);

    if (scrollLocks === 0) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    scrollLocks += 1;

    return () => {
      document.removeEventListener("keydown", onKey);
      const at = stack.indexOf(id);
      if (at !== -1) stack.splice(at, 1);
      for (const child of madeInert) child.removeAttribute("inert");
      scrollLocks -= 1;
      if (scrollLocks === 0) document.body.style.overflow = savedOverflow;
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [open, panel, root, initialFocus]);
}
