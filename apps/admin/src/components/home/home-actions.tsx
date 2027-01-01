"use client";

import { IconRefresh, IconSearch } from "@technova/ui/icons";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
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

/** Reads Home's numbers again on demand. The page re-renders on the server; nothing is kept here. */
export function RefreshButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      onClick={() => start(() => router.refresh())}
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
  );
}
