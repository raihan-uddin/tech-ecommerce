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
 * Recently used values under `key` ("pages", "products", "brands"…), newest first, kept in this
 * browser only (issue 2360). Ids or hrefs only: never prices, names of customers or anything else
 * personal.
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
