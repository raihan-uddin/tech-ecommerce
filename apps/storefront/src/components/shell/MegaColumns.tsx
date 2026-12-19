"use client";

import { cx } from "@technova/ui";
import { useSyncExternalStore } from "react";

export interface MegaColumnLink {
  label: string;
  href: string;
  /** The product count: the digits shown, and the words a screen reader hears instead. */
  count?: { shown: string; spoken: string };
}

export interface MegaColumnData {
  id: string;
  heading: string;
  links: MegaColumnLink[];
}

/** The columns route's answer: each top-level category's columns, by category id. */
export type MegaColumnsBody = Record<string, MegaColumnData[]>;

const loaded = new Map<string, MegaColumnsBody>();
const pending = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

/**
 * Fetches the mega menu columns once per page load (issue 1455). Resolves when they are in, or
 * when the request failed (the panel then shows its footer only, and the next call tries again).
 */
export function loadMegaColumns(src: string): Promise<void> {
  if (loaded.has(src)) return Promise.resolve();
  let request = pending.get(src);
  if (!request) {
    request = fetch(src)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`status ${res.status}`))))
      .then((body: MegaColumnsBody) => {
        loaded.set(src, body);
        listeners.forEach((notify) => notify());
      })
      .catch((err: unknown) => console.error("mega menu columns failed", err))
      .finally(() => pending.delete(src));
    pending.set(src, request);
  }
  return request;
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const caption = "text-caption font-semibold uppercase [:lang(bn)_&]:normal-case";

/** One panel's link columns (F-07b 252:44870), once loaded; nothing before (server render included). */
export function MegaColumns({ src, id }: { src: string; id: string }) {
  const columns = useSyncExternalStore(
    subscribe,
    () => loaded.get(src)?.[id],
    () => undefined,
  );
  if (!columns) return null;
  return columns.map((col) => (
    <div key={col.id} data-mega-column className="flex min-w-0 flex-1 flex-col gap-2.5">
      <p className={cx(caption, "text-fg-muted")}>{col.heading}</p>
      <ul className="flex flex-col gap-2.5">
        {col.links.map((link) => (
          <li key={link.href} className="flex">
            <a
              href={link.href}
              className={cx(
                "flex min-w-0 items-center gap-1.5 rounded-xs text-body font-medium text-fg-primary hover:text-brand-primary-text",
                focus,
              )}
            >
              <span className="min-w-0">{link.label}</span>
              {/* The bare number is for the eye; the link's name reads "IP Camera 30 products" (the hidden
                  words are their own box, so the name has a space before them). */}
              {link.count ? (
                <>
                  <span className="sr-only">{link.count.spoken}</span>
                  <span
                    data-mega-count
                    aria-hidden="true"
                    className="shrink-0 text-caption font-normal text-fg-muted tabular-nums"
                  >
                    {link.count.shown}
                  </span>
                </>
              ) : null}
            </a>
          </li>
        ))}
      </ul>
    </div>
  ));
}
