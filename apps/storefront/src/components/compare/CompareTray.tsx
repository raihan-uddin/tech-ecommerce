"use client";

import { ButtonLink, cx } from "@technova/ui";
import { IconCompare, IconInfo, IconPackage, IconX } from "@technova/ui/icons";
import { useEffect, useState, useSyncExternalStore } from "react";
import { COMPARE_MAX, comparePath, mixesCategories, withoutUnknown } from "../../lib/compare.ts";
import {
  getCompare,
  loadCompare,
  setCompare,
  subscribeCompare,
  toggleCompareItem,
} from "../../lib/compare-store.ts";

export interface CompareTrayLabels {
  /** The region's name ("Products to compare"). */
  region: string;
  /** "Compare ({n}/{max})" with `{n}` left in. */
  title: string;
  compareNow: string;
  clear: string;
  add: string;
  mixed: string;
  /** "Remove {title} from comparison" with `{title}` left in. */
  remove: string;
}

interface Summary {
  id: string;
  title: string;
  categoryIds: string[];
}

// Names already looked up in this page view; a removed chip never asks again.
const known = new Map<string, Summary>();

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * The docked compare tray (issue 152; T-02 198:2130, desktop T-10…T-13): the products in the
 * browser's compare list (lib/compare-store.ts, shared with the header count and the compare
 * buttons) as chips, Compare Now and Clear. Sticky at the bottom of the screen and the last thing
 * in the page's main column, so it stops above the footer instead of covering its links. Phones
 * and tablets (no frame): the chips scroll in their own row and Clear sits beside the title.
 * Nothing renders while the list is empty.
 */
export function CompareTray({
  comparePrefix,
  labels,
}: {
  /** The compare page in this locale ("/compare" or "/bn/compare"), without the query. */
  comparePrefix: string;
  labels: CompareTrayLabels;
}) {
  const ids = useSyncExternalStore(subscribeCompare, getCompare, () => null);
  const [, setLoaded] = useState(0);

  useEffect(() => {
    if (getCompare() === null) loadCompare();
  }, []);

  useEffect(() => {
    const missing = (ids ?? []).filter((id) => !known.has(id));
    if (!missing.length) return;
    let live = true;
    fetch(`/api/compare?ids=${missing.join(",")}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { products: Summary[] } | null) => {
        if (!body) return;
        for (const p of body.products) known.set(p.id, p);
        // A product the shop no longer has leaves the list, so the count matches the chips and
        // a stale id does not use up one of the 4 places.
        const kept = withoutUnknown(
          getCompare() ?? [],
          missing,
          body.products.map((p) => p.id),
        );
        if (kept.length !== (getCompare() ?? []).length) setCompare(kept);
        if (live) setLoaded((n) => n + 1);
      })
      .catch(() => {
        // Offline or backend down: the count still shows, without chips.
      });
    return () => {
      live = false;
    };
  }, [ids]);

  // A hidden marker while empty: the compare buttons skip their "Added" toast on a page with a
  // tray (the tray is the confirmation). Not a wrapper, which would end the tray's sticky range.
  if (!ids?.length) return <span hidden data-compare-tray-host="" />;
  const items = ids.flatMap((id) => known.get(id) ?? []);
  const mixed = mixesCategories(items.map((p) => p.categoryIds));
  const link = `${comparePrefix}${comparePath(ids).replace(/^\/compare/, "")}`;

  return (
    <section
      aria-label={labels.region}
      data-testid="compare-tray"
      data-compare-tray-host=""
      // Toasts and the cookie banner move above the tray while it shows (Toast.tsx, Consent.tsx).
      data-compare-tray=""
      // Text at 200 % on a phone: too high to dock, so it stands below the products.
      className="sticky bottom-20 z-30 mx-auto flex w-full flex-col gap-3 rounded-tile bg-surface-dark px-5 py-3.5 text-fg-inverse shadow-sticky focus-inverse large-text:static md:bottom-6 lg:w-fit lg:max-w-full"
    >
      {/* One row from lg up (chips shrink); phones and tablets: title and Clear, the chips
          scrolling in their own row, then Compare Now. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 lg:flex-nowrap">
        <p className="flex shrink-0 items-center gap-4 text-body font-semibold whitespace-nowrap">
          <IconCompare size={20} />
          {labels.title.replace("{n}", String(ids.length))}
        </p>
        <ul className="flex gap-2 overflow-x-auto max-lg:order-2 max-lg:w-full lg:min-w-0 lg:gap-4 lg:overflow-visible">
          {items.map((p) => (
            <li
              key={p.id}
              className="flex shrink-0 items-center gap-2 rounded-sm bg-surface-dark-2 py-1.5 ps-2.5 pe-1 text-caption lg:min-w-0 lg:shrink"
            >
              <IconPackage size={16} className="shrink-0" />
              <span className="max-w-40 min-w-0 truncate" title={p.title}>
                {p.title}
              </span>
              <button
                type="button"
                aria-label={labels.remove.replace("{title}", p.title)}
                onClick={() => toggleCompareItem(p.id)}
                className={cx(
                  "tap-target flex size-5 shrink-0 items-center justify-center rounded-xs text-fg-inverse-muted hover:text-fg-inverse",
                  focus,
                )}
              >
                <IconX size={12} />
              </button>
            </li>
          ))}
          {ids.length < COMPARE_MAX ? (
            <li className="flex shrink-0">
              <a
                href={link}
                className={cx(
                  "rounded-sm border border-dashed border-fg-muted px-2.5 py-1.5 text-caption text-fg-muted hover:text-fg-inverse",
                  focus,
                )}
              >
                {labels.add}
              </a>
            </li>
          ) : null}
        </ul>
        {/* Primary, not Figma's accent: on dark-brand palettes the accent matches the tray
            (owner, 21 Dec 2026). */}
        <ButtonLink
          href={link}
          variant="primary"
          className="shrink-0 max-md:flex-1 max-lg:order-3"
          data-testid="compare-now"
        >
          {labels.compareNow}
        </ButtonLink>
        <button
          type="button"
          onClick={() => setCompare([])}
          className={cx(
            "tap-target shrink-0 rounded-xs text-body font-medium text-fg-muted hover:text-fg-inverse max-lg:order-1 max-lg:ms-auto",
            focus,
          )}
        >
          {labels.clear}
        </button>
      </div>
      {/* Always in the page, so a screen reader hears the warning when it appears. */}
      <p
        role="status"
        data-testid="compare-mixed"
        className={mixed ? "flex items-center gap-2 text-caption" : "sr-only"}
      >
        {mixed ? (
          <>
            <IconInfo size={16} />
            {labels.mixed}
          </>
        ) : null}
      </p>
    </section>
  );
}
