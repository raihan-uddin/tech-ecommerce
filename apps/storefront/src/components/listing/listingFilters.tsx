import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { facetGroups } from "../../lib/catalog/facet-groups.ts";
import { filterEntries } from "../../lib/catalog/filters.ts";
import type { ListingFilters } from "../../lib/catalog/meili.ts";
import type { Brand, FacetDefinition } from "../../lib/data/facets.ts";
import { AppliedFilters } from "./AppliedFilters.tsx";
import { FacetFilters } from "./FacetFilters.tsx";

/**
 * The filter sidebar / bottom sheet and the applied chips for a listing (#156-#158). Facets
 * exist only when the listing came from Meilisearch (`facets` has counts); otherwise both are
 * null and the page shows the plain grid with the availability toggle.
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
}): Promise<{ sidebar: ReactNode; chips: ReactNode }> {
  const { locale, basePath, keep, filters } = input;
  const t = await getTranslations({ locale, namespace: "filters" });
  const groups = facetGroups({
    facets: input.facets,
    definitions: input.definitions,
    brands: input.brands,
    filters,
    locale,
    labels: { brand: t("brand"), yes: t("yes"), no: t("no") },
  });
  if (!groups.length) return { sidebar: null, chips: null };
  const applied = filterEntries(filters).length;
  return {
    sidebar: (
      <FacetFilters
        action={basePath}
        hidden={keep}
        groups={groups}
        appliedCount={applied}
        labels={{
          title: t("title"),
          open: t("open"),
          apply: t("apply"),
          showResults: t("showResults"),
          close: t("close"),
          count: t("count", { label: "{label}", n: "{n}" }),
        }}
      />
    ),
    chips: (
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
    ),
  };
}
