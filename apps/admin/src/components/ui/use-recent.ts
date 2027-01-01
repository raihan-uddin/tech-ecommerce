"use client";

import { useCallback, useSyncExternalStore } from "react";
import { parseRecent, pushRecent } from "../../lib/ui.ts";

const PREFIX = "tn-admin-recent:";
const listeners = new Set<() => void>();
const cache = new Map<string, { raw: string | null; list: string[] }>();

function read(key: string): string[] {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(PREFIX + key);
  } catch {
    // Storage off (private mode): nothing is remembered.
  }
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.list;
  const list = parseRecent(raw);
  cache.set(key, { raw, list });
  return list;
}

const NONE: string[] = [];

/**
 * Forgets every recent list in this browser. Sign-out calls it, so the next person to sign in on
 * a shared computer does not see what the last one opened (review of #2374).
 */
export function clearRecent(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    for (const k of keys) window.localStorage.removeItem(k);
  } catch {
    return;
  }
  cache.clear();
  for (const notify of listeners) notify();
}

/**
 * Recently used values under `key` ("palette", "brands"…), newest first, kept in this browser
 * only until sign-out (issue 2360). A value holds what its row shows again: an option's value, a
 * page id, or a product's id, title and SKU. Never prices, customers or anything else personal.
 */
export function useRecent(key: string, limit = 5): [string[], (value: string) => void] {
  const list = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      window.addEventListener("storage", notify);
      return () => {
        listeners.delete(notify);
        window.removeEventListener("storage", notify);
      };
    },
    () => read(key),
    () => NONE,
  );
  const remember = useCallback(
    (value: string) => {
      try {
        window.localStorage.setItem(
          PREFIX + key,
          JSON.stringify(pushRecent(read(key), value, limit)),
        );
      } catch {
        return;
      }
      for (const notify of listeners) notify();
    },
    [key, limit],
  );
  return [list, remember];
}
