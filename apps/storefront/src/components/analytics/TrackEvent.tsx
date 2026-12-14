"use client";

import { useEffect, useRef } from "react";
import { localeFreePath, selectItemParams, type GaItem, type GaList } from "../../lib/analytics.ts";
import { track } from "./track.ts";

/**
 * Sends one GA4 event when the page shows (issue 552): view_item, view_cart, purchase, search.
 * The parameters are built on the server from what the page itself shows (for purchase: the
 * order the backend returned). `once`: at most once in this browser under that key.
 */
export function TrackEvent({
  name,
  params,
  once,
  id,
}: {
  name: string;
  params: Record<string, unknown>;
  once?: string;
  /**
   * What makes it a new event; default the parameters. The cart passes a fixed id, so changing a
   * quantity (the page re-renders with new totals) is not a second view_cart.
   */
  id?: string;
}) {
  // One event per page view: the same page re-rendering with the same data sends nothing.
  const key = `${name}:${once ?? id ?? JSON.stringify(params)}`;
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (sent.current === key) return;
    sent.current = key;
    track(name, params, once);
    // `params` is part of `key`.
  }, [key, name, once]);
  return null;
}

/**
 * A product list (issue 552): `view_item_list` when it shows, `select_item` when a card's link is
 * followed. Clicks are read on the list element (`data-ga-list`), so the cards stay server
 * components; a link is matched to its card by the product path, with or without `/bn`.
 */
export function ListTracker({
  list,
  params,
  items,
}: {
  list: GaList;
  /** The view_item_list parameters (viewItemListParams). */
  params: Record<string, unknown>;
  /** Locale-free product path → that card's item, for select_item. */
  items: Record<string, GaItem>;
}) {
  const id = list.id;
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.(
        `[data-ga-list="${CSS.escape(id)}"] a[href]`,
      );
      if (!a) return;
      const path = localeFreePath(new URL((a as HTMLAnchorElement).href).pathname);
      const item = items[path];
      if (item) track("select_item", selectItemParams(item, list));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [id, items, list]);
  return <TrackEvent name="view_item_list" params={params} />;
}
