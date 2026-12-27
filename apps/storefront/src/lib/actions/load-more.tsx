"use server";

import { formatNumber } from "@technova/ui";
import type { Locale } from "next-intl";
import type { ReactNode } from "react";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { ProductGrid } from "../../components/ProductGrid.tsx";
import { routing } from "../../i18n/routing.ts";
import { descendantIds } from "../catalog/categories.ts";
import { parseFilters } from "../catalog/filters.ts";
import { LIMITS, SORTS, VIEWS, type ListingState } from "../catalog/listing.ts";
import { listCategories } from "../data/categories.ts";
import { getCategoryMeta } from "../data/facets.ts";
import type { LoadMoreRequest } from "../catalog/load-more.ts";
import { READ_LIMIT_MS, withReadLimit } from "../read-limit.ts";
import { listCategory } from "../search.ts";

export interface LoadMoreResult {
  page: number;
  limit: ListingState["limit"];
  total: number;
  /** Products on this page. */
  count: number;
  showing: string;
  grid: ReactNode;
}

function accepted(input: LoadMoreRequest): input is LoadMoreRequest {
  if (!input || typeof input !== "object") return false;
  if (!hasLocale(routing.locales, input.locale)) return false;
  if (typeof input.handle !== "string" || !/^[a-z0-9-]{1,80}$/.test(input.handle)) return false;
  // The raw query only: at most 40 keys, short safe keys, a few short string values each.
  const { query } = input;
  if (!query || typeof query !== "object" || Array.isArray(query)) return false;
  const entries = Object.entries(query);
  if (entries.length > 40) return false;
  for (const [key, value] of entries) {
    if (!/^[a-z0-9_]{1,40}$/.test(key)) return false;
    const values = Array.isArray(value) ? value : [value];
    if (values.length > 20) return false;
    if (!values.every((v) => typeof v === "string" && v.length <= 200)) return false;
  }
  const { state } = input;
  if (!state || !SORTS.includes(state.sort) || !VIEWS.includes(state.view)) return false;
  if (!(LIMITS as readonly number[]).includes(state.limit)) return false;
  if (!Number.isInteger(state.page) || state.page < 1 || state.page > 500) return false;
  if (!Number.isInteger(state.upto) || state.upto < 1 || state.upto > 10) return false;
  if (typeof state.inStock !== "boolean") return false;
  if (input.brand !== undefined && !/^[a-z0-9-]{1,80}$/.test(input.brand)) return false;
  if (input.attribute !== undefined) {
    if (!input.attribute || typeof input.attribute !== "object") return false;
    if (!/^[a-z0-9_]{1,40}$/.test(input.attribute.key)) return false;
    if (!/^[A-Za-z0-9._+-]{1,80}$/.test(input.attribute.value)) return false;
  }
  return true;
}

/** The next category page, rendered the same way as the listing. Null when the request is refused. */
export async function loadMoreGrid(input: LoadMoreRequest): Promise<LoadMoreResult | null> {
  return withReadLimit(READ_LIMIT_MS, () => nextPage(input)); // only reads
}

async function nextPage(input: LoadMoreRequest): Promise<LoadMoreResult | null> {
  if (!accepted(input)) return null;
  const locale = input.locale as Locale;
  try {
    // Everything the search sees is rebuilt here from the handle and the raw query, exactly as
    // the category page does (parseFilters allowlists keys and values; ids come from the tree).
    const [categories, meta] = await Promise.all([listCategories(), getCategoryMeta(input.handle)]);
    const record = categories.find((c) => c.handle === input.handle);
    if (!record) return null;
    const definitions = meta.facets;
    const parsed = parseFilters(
      input.query,
      definitions.map((d) => d.key),
    );
    const filters = input.brand
      ? { ...parsed, brands: [input.brand] }
      : input.attribute
        ? {
            ...parsed,
            attrs: { ...parsed.attrs, [input.attribute.key]: [input.attribute.value] },
          }
        : parsed;
    const listing = await listCategory({
      handle: record.handle,
      categoryIds: descendantIds(categories, record.id),
      state: { ...input.state, upto: 1 },
      filters,
      attrKeys: definitions.map((d) => d.key),
      numericAttrs: new Set(definitions.filter((d) => d.type === "number").map((d) => d.key)),
      ...(input.brand ? { brand: input.brand } : {}),
      ...(input.attribute ? { attribute: input.attribute } : {}),
    });
    if (input.state.page > listing.totalPages || listing.items.length === 0) return null;
    const [tCategory, tProduct] = await Promise.all([
      getTranslations({ locale, namespace: "category" }),
      getTranslations({ locale, namespace: "product" }),
    ]);
    const to = listing.from + listing.items.length - 1;
    return {
      page: input.state.page,
      limit: input.state.limit,
      total: listing.total,
      count: listing.items.length,
      showing: tCategory("showing", {
        from: formatNumber(listing.from),
        to: formatNumber(to),
        total: formatNumber(listing.total),
      }),
      grid: (
        <ProductGrid
          products={listing.items}
          locale={locale}
          t={tProduct}
          columns={3}
          view={input.state.view}
          quickView
        />
      ),
    };
  } catch (err) {
    console.error("load more failed", err);
    return null;
  }
}
