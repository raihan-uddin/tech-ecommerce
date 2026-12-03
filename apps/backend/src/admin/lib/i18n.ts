import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { apiGet } from "./sdk";

// One language at a time on our admin screens (owner feedback, 3 Dec 2026): English by default,
// বাংলা on request, remembered per staff user in this browser. Medusa's own pages stay English.

export type Lang = "en" | "bn";
export type Text = { en: string; bn: string };

export const DEFAULT_LANG: Lang = "en";

export function storageKey(userId: string): string {
  return `technova.admin.lang.${userId}`;
}

/** Anything but a saved "bn" is English. */
export function parseLang(value: unknown): Lang {
  return value === "bn" ? "bn" : DEFAULT_LANG;
}

const chosen = new Map<string, Lang>();
const listeners = new Set<() => void>();

/** The saved language for this staff user (English when nothing is saved or storage is blocked). */
export function readLang(userId: string): Lang {
  let lang = chosen.get(userId);
  if (!lang) {
    try {
      lang = parseLang(globalThis.localStorage?.getItem(storageKey(userId)));
    } catch {
      lang = DEFAULT_LANG;
    }
    chosen.set(userId, lang);
  }
  return lang;
}

/** Saves the choice and re-renders every screen and widget that shows our text. */
export function writeLang(userId: string, lang: Lang): void {
  chosen.set(userId, lang);
  try {
    globalThis.localStorage?.setItem(storageKey(userId), lang);
  } catch {
    // Private window or blocked storage: the choice lasts until the page reloads.
  }
  listeners.forEach((l) => l());
}

export function subscribeLang(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The signed-in staff member's language, a setter, and `t()` to pick one string of a pair. */
export function useLang() {
  const { data } = useQuery({
    queryKey: ["users-me"],
    queryFn: () => apiGet<{ user: { id: string } }>("/admin/users/me"),
    staleTime: Infinity,
  });
  const userId = data?.user.id;
  const lang = useSyncExternalStore(subscribeLang, () =>
    userId ? readLang(userId) : DEFAULT_LANG,
  );
  return {
    lang,
    setLang: (next: Lang) => {
      if (userId) writeLang(userId, next);
    },
    t: (text: Text) => text[lang],
  };
}
