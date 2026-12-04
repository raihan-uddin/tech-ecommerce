import { formatNumber, formatPrice } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { facetGroups } from "../../lib/catalog/facet-groups.ts";
import { filterEntries, PRICE_MAX, PRICE_MIN } from "../../lib/catalog/filters.ts";
import {
  NO_FILTERS,
  STOCK_FACET,
  type ListingFilters,
  type PriceBounds,
} from "../../lib/catalog/meili.ts";
import type { Brand, FacetDefinition } from "../../lib/data/facets.ts";
import { AppliedFilters, listingHref } from "./AppliedFilters.tsx";
import { FacetSidebar, FilterSheet } from "./FacetFilters.tsx";

/**
 * The desktop filter sidebar, the phone/tablet filter sheet and the active-filter chips for a
 * listing (#156-#158, T-02 198:1929). Facets, counts and the price range exist only when the
 * listing came from Meilisearch (`indexed`); otherwise the sidebar and the sheet hold
 * availability (and the sheet sort) only, the one filter the Store API fallback applies.
 */
export async function listingFilters(input: {
  locale: Locale;
  basePath: string;
  /** Parameters that survive a filter change (q, sort, limit, in_stock); page resets. */
  keep: readonly (readonly [string, string])[];
  filters: ListingFilters;
  /** false = Store API fallback: no facets, counts or price range, and no filter is applied. */
  indexed: boolean;
  facets: Record<string, Record<string, number>>;
  priceBounds: PriceBounds | null;
  definitions: readonly FacetDefinition[];
  brands: readonly Brand[];
  /** Availability, and the result count for the sheet's button. */
  inStock: boolean;
  total: number;
  /** Search: category links with counts for the sidebar's first card. */
  categories?: {
    title: string;
    items: readonly { label: string; href: string; current: boolean }[];
  };
}): Promise<{ sidebar: ReactNode; sheet: ReactNode; chips: ReactNode }> {
  const { locale, basePath, keep, indexed } = input;
  const filters = indexed ? input.filters : NO_FILTERS;
  const [t, tCategory] = await Promise.all([
    getTranslations({ locale, namespace: "filters" }),
    getTranslations({ locale, namespace: "category" }),
  ]);
  const groups = facetGroups({
    facets: indexed ? input.facets : {},
    definitions: input.definitions,
    brands: input.brands,
    filters,
    locale,
    labels: { brand: t("brand"), yes: t("yes"), no: t("no") },
  });
  const applied = filterEntries(filters);
  const labels = {
    title: t("title"),
    open: t("open"),
    apply: t("apply"),
    showResults: t("showResults"),
    showCount: t("showCount", { count: input.total, n: formatNumber(input.total) }),
    clearAll: t("clearAll"),
    close: t("close"),
    count: t("count", { label: "{label}", n: "{n}" }),
    availability: tCategory("availability"),
    inStockOnly: tCategory("inStockOnly"),
    reset: t("reset"),
    inStock: t("inStock"),
    price: t("price"),
    priceMin: t("priceMin"),
    priceMax: t("priceMax"),
    selected: t("selected", { n: "{n}" }),
    searchBrand: t("searchBrand"),
    showMore: t("showMore", { n: "{n}" }),
    showLess: t("showLess"),
    matches: t("matches", { n: "{n}", total: "{total}", q: "{q}" }),
  };
  const price = filters.price;
  const priceEntries = applied.filter(([k]) => k === PRICE_MIN || k === PRICE_MAX);
  const bounds = indexed ? input.priceBounds : null;
  const others = keep.filter(([k]) => k !== "in_stock");
  // Without a slider the applied range is still carried.
  const sheetKeep = bounds ? others : [...others, ...priceEntries];
  const inStockCount = indexed ? input.facets[STOCK_FACET]?.true : undefined;
  return {
    sidebar: (
      <FacetSidebar
        action={basePath}
        // Without a slider the applied range is still carried.
        hidden={bounds ? others : [...others, ...priceEntries]}
        groups={groups}
        price={bounds ? { bounds, applied: price ?? {} } : null}
        {...(input.categories ? { categories: input.categories } : {})}
        inStock={{
          checked: input.inStock,
          ...(inStockCount !== undefined ? { count: inStockCount } : {}),
        }}
        labels={labels}
      />
    ),
    sheet: (
      <FilterSheet
        action={basePath}
        hidden={sheetKeep}
        groups={groups}
        price={bounds ? { bounds, applied: price ?? {} } : null}
        labels={labels}
        appliedCount={
          applied.length - priceEntries.length + (price ? 1 : 0) + (input.inStock ? 1 : 0)
        }
        inStock={input.inStock}
        // Clear all: no filters and no availability filter; the sort stays.
        clearHref={listingHref(basePath, others)}
      />
    ),
    chips: (
      <AppliedFilters
        basePath={basePath}
        keep={keep}
        filters={filters}
        groups={groups}
        inStock={input.inStock}
        labels={{
          applied: t("applied"),
          clearAll: t("clearAll"),
          inStock: t("inStock"),
          price:
            price?.min !== undefined && price.max !== undefined
              ? `${formatPrice(price.min)} – ${formatPrice(price.max)}`
              : price?.min !== undefined
                ? t("priceFrom", { price: formatPrice(price.min) })
                : price?.max !== undefined
                  ? t("priceUpTo", { price: formatPrice(price.max) })
                  : "",
          remove: (label) => t("remove", { label }),
        }}
      />
    ),
  };
}
