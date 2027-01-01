/**
 * Apps & integrations (issue 576, B07 149:2674): what the shop is connected to, read on the server
 * from existing Admin API routes and cut down to what a card shows. No field value leaves this
 * file: not a key, not a masked key, not an address or ID. Only the mode of a connector that has
 * one (off / sandbox / live) decides whether it counts as switched off.
 */

import { APPS } from "./messages.ts";

export type AppCategory =
  "payments" | "couriers" | "messaging" | "marketing" | "analytics" | "security";
export type AppState = "connected" | "untested" | "attention" | "off";

export type AppCard = {
  id: string;
  name: string;
  category: AppCategory;
  line: string;
  state: AppState;
  /** When the last connection test ran (ISO), for "connected" and "attention". */
  tested_at: string | null;
  /** The old-admin page where it is set: `/settings/business` or `/seo`. */
  where: "/settings/business" | "/seo";
};

/** The parts of `GET /admin/integrations` this screen reads (the rest is never passed on). */
type ConnectorView = {
  slug: string;
  name: string;
  category: string;
  configured: boolean;
  fields?: { key: string; secret: boolean; value: unknown; options: string[] | null }[];
  last_test_at: string | null;
  last_test_ok: boolean | null;
};

const CATEGORIES: readonly AppCategory[] = [
  "payments",
  "couriers",
  "messaging",
  "marketing",
  "analytics",
  "security",
];

const asCategory = (c: string): AppCategory =>
  (CATEGORIES as readonly string[]).includes(c) ? (c as AppCategory) : "analytics";

/** A connector's mode when it has a fixed-list `mode` field (couriers, email); null otherwise. */
function modeOf(view: ConnectorView): string | null {
  const field = view.fields?.find((f) => f.key === "mode" && !f.secret && f.options);
  return typeof field?.value === "string" ? field.value : null;
}

export function connectorCard(view: ConnectorView): AppCard {
  const off = !view.configured || modeOf(view) === "off";
  const state: AppState = off
    ? "off"
    : view.last_test_ok === false
      ? "attention"
      : view.last_test_ok === true
        ? "connected"
        : "untested";
  return {
    id: view.slug,
    name: view.name,
    category: asCategory(view.category),
    line: APPS.lines[view.slug] ?? APPS.categories[asCategory(view.category)],
    state,
    tested_at: state === "connected" || state === "attention" ? view.last_test_at : null,
    where: "/settings/business",
  };
}

/** The shop's own SEO helpers, from the SEO Center's reads (`content.view`). */
export function seoCards(input: {
  indexnow: { enabled?: unknown } | null;
  feeds: { available?: unknown } | null;
}): AppCard[] {
  const cards: AppCard[] = [];
  if (input.indexnow) {
    cards.push({
      id: "indexnow",
      name: APPS.indexnow,
      category: "analytics",
      line: APPS.lines.indexnow!,
      state: input.indexnow.enabled === true ? "connected" : "off",
      tested_at: null,
      where: "/seo",
    });
  }
  if (input.feeds) {
    cards.push({
      id: "feeds",
      name: APPS.feeds,
      category: "marketing",
      line: APPS.lines.feeds!,
      state: input.feeds.available === true ? "connected" : "attention",
      tested_at: null,
      where: "/seo",
    });
  }
  return cards;
}

/** All cards, in the categories' order, then by name. */
export function appCards(input: {
  integrations: { integrations?: unknown } | null;
  indexnow: { enabled?: unknown } | null;
  feeds: { available?: unknown } | null;
}): AppCard[] {
  const views = Array.isArray(input.integrations?.integrations)
    ? (input.integrations.integrations as ConnectorView[])
    : [];
  return [...views.map(connectorCard), ...seoCards(input)].sort(
    (a, b) =>
      CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category) ||
      a.name.localeCompare(b.name),
  );
}

/** The filter chips: "all", then only the categories that have a card. */
export function categoriesOf(cards: AppCard[]): AppCategory[] {
  return CATEGORIES.filter((c) => cards.some((card) => card.category === c));
}

export const isOn = (card: AppCard) => card.state !== "off";
