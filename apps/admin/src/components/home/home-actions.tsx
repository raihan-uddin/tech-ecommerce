"use client";

import { IconRefresh, IconSearch } from "@technova/ui/icons";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { HOME } from "../../lib/messages.ts";
import { OPEN_PALETTE_EVENT } from "../../lib/ui.ts";
import { pillClass } from "../ui/classes.ts";

/** "Find a product": opens the top bar's ⌘K search. */
export function FindProductButton() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new Event(OPEN_PALETTE_EVENT))}
      className={pillClass("secondary")}
    >
      <IconSearch size={16} aria-hidden />
      {HOME.actions.find}
    </button>
  );
}

const EVERY_MS = 2 * 60 * 1000;

/**
 * Reads Home's numbers again: on a click, when the tab comes back into view after a while, and
 * every two minutes while it is in view. The page re-renders on the server; nothing is kept here.
 */
export function RefreshButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [done, setDone] = useState(false);

  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      // 5 s of slack: an interval tick a little early is not skipped.
      if (document.visibilityState !== "visible" || Date.now() - last < EVERY_MS - 5_000) return;
      last = Date.now();
      router.refresh();
    };
    const timer = window.setInterval(refresh, EVERY_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setDone(false);
          start(() => {
            router.refresh();
            setDone(true);
          });
        }}
        aria-busy={pending}
        className={pillClass("ghost")}
      >
        <IconRefresh
          size={16}
          aria-hidden
          className={pending ? "motion-safe:animate-spin" : undefined}
        />
        {HOME.actions.refresh}
      </button>
      <span role="status" className="sr-only">
        {done && !pending ? HOME.actions.refreshed : ""}
      </span>
    </>
  );
}
