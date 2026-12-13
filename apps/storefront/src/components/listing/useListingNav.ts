"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore, type FormEvent } from "react";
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
 * `onSubmit` for a listing GET form: pushes `action?fields` with `{ scroll: false }`. With
 * `toResults` (the phone filter sheet) it then scrolls to the results list, not the page top.
 */
export function useListingSubmit(toResults = false) {
  const router = useRouter();
  const [isPending, start] = useTransition();
  const scrollAfter = useRef(false);
  useEffect(() => {
    setPending(isPending);
    if (!isPending && scrollAfter.current) {
      scrollAfter.current = false;
      scrollToResults();
    }
  }, [isPending]);
  return (e: FormEvent<HTMLFormElement>, after?: () => void) => {
    const form = e.currentTarget;
    const action = form.getAttribute("action") ?? window.location.pathname;
    const data = new URLSearchParams();
    for (const [k, v] of new FormData(form))
      if (typeof v === "string" && v !== "") data.append(k, v);
    e.preventDefault();
    const query = data.toString();
    after?.();
    scrollAfter.current = toResults;
    start(() => router.push(query ? `${action}?${query}` : action, { scroll: false }));
  };
}
