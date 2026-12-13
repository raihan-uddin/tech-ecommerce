// The compare list in the browser (issue 193), kept in localStorage (lib/compare.ts). The header
// count, the compare buttons and the compare page subscribe here; a change is published at once.

import { COMPARE_KEY, parseStoredCompare, toggleCompare } from "./compare.ts";

export const COMPARE_CHANGED = "tn-compare";

let current: readonly string[] | null = null;

export const getCompare = () => current;

export const subscribeCompare = (onChange: () => void) => {
  window.addEventListener(COMPARE_CHANGED, onChange);
  // Another tab changed the list.
  const onStorage = (e: StorageEvent) => {
    if (e.key === COMPARE_KEY) loadCompare();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(COMPARE_CHANGED, onChange);
    window.removeEventListener("storage", onStorage);
  };
};

function publish(next: readonly string[]) {
  if (current && current.length === next.length && current.every((x, i) => x === next[i])) return;
  current = next;
  window.dispatchEvent(new Event(COMPARE_CHANGED));
}

/** Reads the stored list (storage blocked: empty). */
export function loadCompare(): readonly string[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(COMPARE_KEY);
  } catch {
    // Private mode or site data off: the list lives for this page only.
  }
  publish(parseStoredCompare(raw));
  return current!;
}

/** Replaces the list (the compare page with a shared link, Clear all, remove). */
export function setCompare(ids: readonly string[]) {
  try {
    if (ids.length) window.localStorage.setItem(COMPARE_KEY, JSON.stringify(ids));
    else window.localStorage.removeItem(COMPARE_KEY);
  } catch {
    // Storage blocked: kept for this page only.
  }
  publish([...ids]);
}

/** Adds or removes one product; "full" when 4 are already chosen. */
export function toggleCompareItem(id: string): "added" | "removed" | "full" {
  const list = current ?? loadCompare();
  const next = toggleCompare(list, id);
  if (!next) return "full";
  setCompare(next);
  return next.length > list.length ? "added" : "removed";
}
