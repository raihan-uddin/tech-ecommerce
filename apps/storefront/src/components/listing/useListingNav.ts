"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useSyncExternalStore, type FormEvent } from "react";
import { useTransition } from "react";

// A filter, sort or page-size change is a client-side navigation that keeps the scroll position
// and the state of the filter sidebar (open groups, brand search). The results grid reads the
// pending flag to show a light loading state. Without JS the GET forms still submit normally.

let pending = false;
const listeners = new Set<() => void>();
function setPending(value: boolean) {
  if (pending === value) return;
  pending = value;
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

/** True while a filter/sort/limit navigation is loading (for the results grid). */
export function useListingPending(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => pending,
    () => false,
  );
}

/** The top of the results list: the section the listing heading labels. */
function scrollToResults() {
  document
    .getElementById("listing-heading")
    ?.closest("section")
    ?.scrollIntoView({ block: "start" });
}

/**
 * Pushes a listing URL with `{ scroll: false }`. With `toResults` (the phone filter sheet) it then
 * scrolls to the results list, not the page top. Updates the shared pending flag.
 */
export function useListingPush(toResults = false) {
  const router = useRouter();
  const [isPending, start] = useTransition();
  const scrollAfter = useRef(false);
  const mine = useRef(false);
  // The link that started a navigation can leave the page with it (the last chip): the flag must
  // not stay on.
  useEffect(
    () => () => {
      if (mine.current) setPending(false);
    },
    [],
  );
  useEffect(() => {
    mine.current = isPending;
    setPending(isPending);
    if (!isPending && scrollAfter.current) {
      scrollAfter.current = false;
      scrollToResults();
    }
  }, [isPending]);
  return (href: string) => {
    scrollAfter.current = toResults;
    start(() => router.push(href, { scroll: false }));
  };
}

/** `onSubmit` for a listing GET form: pushes `action?fields` without scrolling. */
export function useListingSubmit(toResults = false) {
  const push = useListingPush(toResults);
  return (e: FormEvent<HTMLFormElement>, after?: () => void) => {
    const form = e.currentTarget;
    const action = form.getAttribute("action") ?? window.location.pathname;
    const data = new URLSearchParams();
    for (const [k, v] of new FormData(form))
      if (typeof v === "string" && v !== "") data.append(k, v);
    e.preventDefault();
    const query = data.toString();
    after?.();
    push(query ? `${action}?${query}` : action);
  };
}

/**
 * Keeps the boxes and selects of a listing form equal to what the list is filtered by (issue
 * 1983): after a choice they hold their own state, which Back, a removed chip or "Clear all" would
 * leave behind. Returns the form's ref. The fields are set in place, so focus stays where it is.
 * `selects`: the applied value per select name. Call it after `useListingSubmit`.
 */
export function useListingFields(selects: Record<string, string> = {}) {
  const form = useRef<HTMLFormElement>(null);
  const loaded = useRef(false);
  useListingPending(); // renders again when a navigation ends, also one started elsewhere
  const show = useEffectEvent(() => {
    // While a choice is loading, the fields show the choice.
    if (pending || !form.current) return;
    for (const el of form.current.elements) {
      if (el instanceof HTMLInputElement && el.type === "checkbox") el.checked = el.defaultChecked;
      else if (el instanceof HTMLSelectElement && Object.hasOwn(selects, el.name))
        el.value = selects[el.name]!;
    }
  });
  useEffect(() => {
    if (loaded.current) show();
  });
  useEffect(() => {
    loaded.current = true;
    // Coming back to the page or reloading it, the browser fills in the last choice again. On a
    // first visit a changed field is a choice made before React was ready: left alone.
    const [visit] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    const timer = setTimeout(() => {
      if (visit && visit.type !== "navigate") show();
    });
    const back = (e: PageTransitionEvent) => {
      if (e.persisted) show();
    };
    window.addEventListener("pageshow", back);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pageshow", back);
    };
  }, []);
  return form;
}
