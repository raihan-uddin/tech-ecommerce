import "server-only";
import type { Locale } from "next-intl";
import { unstable_cache } from "next/cache";
import { routing } from "../i18n/routing.ts";
import {
  buildCategoryTree,
  categoryProductCounts,
  descendantIds,
  href,
  tabCategories,
  type CategoryNode,
  type CategoryRecord,
} from "./catalog/categories.ts";
import { categoryRow, toCardProduct, type CardProduct } from "./catalog/products.ts";
import { listCategories } from "./data/categories.ts";
import { catalogProducts } from "./data/catalog-memory.ts";
import { listProducts } from "./data/products.ts";
import { lastGood } from "./data/last-good.ts";
import { tags } from "./data/tags.ts";
import { listedProducts } from "./catalog/listing.ts";
import { getOutOfStockMode } from "./data/settings.ts";

// The home page's category tabs (Figma 198:217, issues 143, 881, 1449): "All" is rendered with
// the page; the category tabs' cards are loaded when a shopper is about to open one
// (actions/home-tabs.tsx), from the same cached rows the page uses.

/** Cards per category tab (two desktop rows). */
export const ROW = 10;
/** Category tabs after "All". */
export const CATEGORY_TABS = 5;
/** How many of a category's newest products are read to find ROW indexable ones. */
const ROW_POOL = 30;

export interface HomeTab {
  id: string;
  label: string;
  products: CardProduct[];
  /** "View all" under a category tab. */
  more?: { href: string; label: string };
}

/** Newest products of the first categories of the strip, for the category tabs (issue 143, 881). */
async function categoryRows(categories: CategoryRecord[], counts: ReadonlyMap<string, number>) {
  // Only CATEGORY_TABS tiles become tabs, so tiles are fetched that many at a time, in strip
  // order, until that many rows have a card to show (issue 974). A tile whose products are all
  // noindex (no photo yet) is skipped as before and the next tile fills its place.
  const tops = tabCategories(buildCategoryTree(categories, routing.defaultLocale), counts);
  const rows: { id: string; cards: CardProduct[] }[] = [];
  let shown = 0;
  for (let i = 0; i < tops.length && shown < CATEGORY_TABS;) {
    const take = CATEGORY_TABS - shown;
    const batch = await Promise.all(
      tops.slice(i, i + take).map(async (top) => ({
        id: top.id,
        cards: categoryRow(
          (
            await listProducts({
              categoryIds: descendantIds(categories, top.id),
              limit: ROW_POOL,
              order: "-created_at",
            })
          ).products.map(toCardProduct),
          ROW,
        ),
      })),
    );
    i += take;
    rows.push(...batch);
    shown += batch.filter((row) => row.cards.length).length;
  }
  return rows;
}

/** A category tab's row: its category (name per locale) and its cards. */
export interface HomeTabRow {
  handle: string;
  path: string;
  names: Record<string, string>;
  cards: CardProduct[];
}

/**
 * The category tabs' rows, kept in the data cache until a product or the catalogue changes: the
 * page and every tab request read this, so a tab never costs a backend call of its own. Only
 * categories this catalogue has, with at least one card, in the page's order.
 */
const cachedTabRows = unstable_cache(
  async (): Promise<HomeTabRow[]> => {
    const [categories, catalogue, mode] = await Promise.all([
      listCategories(),
      catalogProducts(),
      getOutOfStockMode(),
    ]);
    // With `hide` (issue 817) only categories whose listing has products get a tab; a tab's cards
    // still include sold-out ones (carousels are not listings).
    const all = listedProducts(catalogue, mode);
    const counts = categoryProductCounts(
      categories,
      all.map((p) => (p.categories ?? []).map((c) => c.id)),
    );
    const rows = await categoryRows(categories, counts);
    const nodes = Object.fromEntries(
      routing.locales.map((l) => [
        l,
        buildCategoryTree(categories, l).flatMap((c): CategoryNode[] => [c, ...c.children]),
      ]),
    );
    return rows.flatMap((row): HomeTabRow[] => {
      const node = nodes[routing.defaultLocale]!.find((c) => c.id === row.id);
      if (!node || !row.cards.length) return [];
      const names = Object.fromEntries(
        routing.locales.map((l) => [l, nodes[l]!.find((c) => c.id === row.id)?.name ?? node.name]),
      );
      return [{ handle: node.handle, path: node.path, names, cards: row.cards }];
    });
  },
  ["home-tab-rows"],
  { tags: [tags.listing, tags.catalog], revalidate: 600 },
);
export const homeTabRows = () => lastGood("home-tab-rows", cachedTabRows);

/** The category tabs in `locale`, at most CATEGORY_TABS. */
export function categoryTabs(
  rows: readonly HomeTabRow[],
  locale: Locale,
  viewAllIn: (category: string) => string,
): HomeTab[] {
  return rows.slice(0, CATEGORY_TABS).map((row) => {
    const name = row.names[locale] ?? row.names[routing.defaultLocale] ?? row.handle;
    return {
      id: row.handle,
      label: name,
      products: row.cards,
      more: { href: href(row.path, locale), label: viewAllIn(name) },
    };
  });
}
