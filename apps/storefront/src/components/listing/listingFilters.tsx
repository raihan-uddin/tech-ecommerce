import { formatNumber, type SelectOption } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { facetGroups } from "../../lib/catalog/facet-groups.ts";
import { filterEntries } from "../../lib/catalog/filters.ts";
import type { ListingFilters } from "../../lib/catalog/meili.ts";
import type { Brand, FacetDefinition } from "../../lib/data/facets.ts";
import { AppliedFilters, listingHref } from "./AppliedFilters.tsx";
import { FacetSidebar, FilterSheet } from "./FacetFilters.tsx";

/**
 * The desktop filter sidebar, the phone/tablet filter sheet and the applied chips for a listing
 * (#156-#158). Facets exist only when the listing came from Meilisearch (`facets` has counts);
 * otherwise the sidebar and chips are null and the sheet holds sort and availability only.
 */
export async function listingFilters(input: {
  locale: Locale;
  basePath: string;
  /** Parameters that survive a filter change (q, sort, limit, in_stock); page resets. */
  keep: readonly (readonly [string, string])[];
  filters: ListingFilters;
  facets: Record<string, Record<string, number>>;
  definitions: readonly FacetDefinition[];
  brands: readonly Brand[];
  /** For the sheet: current sort and availability, the sort choices and the result count. */
  sort: string;
  sortOptions: readonly SelectOption[];
  inStock: boolean;
  total: number;
}): Promise<{ sidebar: ReactNode; sheet: ReactNode; chips: ReactNode }> {
  const { locale, basePath, keep, filters } = input;
  const [t, tCategory] = await Promise.all([
    getTranslations({ locale, namespace: "filters" }),
    getTranslations({ locale, namespace: "category" }),
  ]);
  const groups = facetGroups({
    facets: input.facets,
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
    sort: tCategory("sort"),
  };
  // In the sheet sort and availability are fields of the form, so they are not kept as hidden ones.
  const sheetKeep = keep.filter(([k]) => k !== "sort" && k !== "in_stock");
  return {
    sidebar: groups.length ? (
      <FacetSidebar action={basePath} hidden={keep} groups={groups} labels={labels} />
    ) : null,
    sheet: (
      <FilterSheet
        action={basePath}
        hidden={sheetKeep}
        groups={groups}
        labels={labels}
        appliedCount={applied.length + (input.inStock ? 1 : 0)}
        sort={input.sort}
        sortOptions={input.sortOptions}
        inStock={input.inStock}
        // Clear all: no facet filters and no availability filter; the sort stays.
        clearHref={listingHref(
          basePath,
          keep.filter(([k]) => k !== "in_stock"),
        )}
      />
    ),
    chips: groups.length ? (
      <AppliedFilters
        basePath={basePath}
        keep={keep}
        filters={filters}
        groups={groups}
        labels={{
          applied: t("applied"),
          clearAll: t("clearAll"),
          remove: (label) => t("remove", { label }),
        }}
      />
    ) : null,
  };
}
