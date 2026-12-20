"use client";

import { cx } from "@technova/ui";
import { useSyncExternalStore } from "react";
import type { MegaColumnView, MegaPanelColumns } from "../../lib/catalog/mega-menu.ts";

/** The columns route's answer: each top-level category's columns around its brand column, by id. */
export type MegaColumnsBody = Record<string, Pick<MegaPanelColumns, "before" | "after">>;

const loaded = new Map<string, MegaColumnsBody>();
const pending = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

/**
 * Fetches the mega menu columns once per page load (issue 1455). Resolves when they are in, or
 * when the request failed (the panel then shows what the page has, and the next call tries again).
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

/** One panel column (F-07b 252:44870): the page renders the brand column with it, server side. */
export function MegaColumn({ col }: { col: MegaColumnView }) {
  return (
    <div data-mega-column className="flex min-w-0 flex-1 flex-col gap-2.5">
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
  );
}

/** The columns of one panel before or after its brand column, once loaded; nothing before. */
export function MegaColumns({
  src,
  id,
  part,
}: {
  src: string;
  id: string;
  part: "before" | "after";
}) {
  const columns = useSyncExternalStore(
    subscribe,
    () => loaded.get(src)?.[id]?.[part],
    () => undefined,
  );
  return columns?.map((col) => <MegaColumn key={col.id} col={col} />) ?? null;
}
