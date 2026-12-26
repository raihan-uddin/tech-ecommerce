import type { Locale } from "next-intl";
import type { Brand, FacetDefinition } from "../data/facets.ts";
import { ATTR_PARAM } from "./filters.ts";
import type { ListingFilters } from "./meili.ts";
import { attributeName, enumDisplay, localLabel } from "./product-detail.ts";

// Facet groups for the filter sidebar (#156): labels from the brand list and the facet
// definitions, counts from Meilisearch's facetDistribution. Values with no count are dropped
// unless applied (an applied filter must stay visible so it can be removed).

export interface FacetOption {
  value: string;
  label: string;
  count: number;
  checked: boolean;
}

export interface FacetGroup {
  /** Query parameter: `brand` or `attr_<key>`. */
  param: string;
  label: string;
  /** Pill chips when the facet definition asks for them; checkbox rows otherwise. */
  display: "checkbox" | "chip";
  options: FacetOption[];
}

interface Labels {
  brand: string;
  yes: string;
  no: string;
}

function options(
  distribution: Record<string, number> | undefined,
  applied: string[],
  label: (value: string) => string,
): FacetOption[] {
  const values = new Set([...Object.keys(distribution ?? {}), ...applied]);
  return [...values]
    .map((value) => ({
      value,
      label: label(value),
      count: distribution?.[value] ?? 0,
      checked: applied.includes(value),
    }))
    .filter((o) => o.count > 0 || o.checked)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function facetGroups(input: {
  facets: Record<string, Record<string, number>>;
  definitions: readonly FacetDefinition[];
  brands: readonly Brand[];
  filters: ListingFilters;
  locale: Locale;
  labels: Labels;
}): FacetGroup[] {
  const { facets, definitions, brands, filters, locale, labels } = input;
  const brandName = new Map(brands.map((b) => [b.handle, b.name]));
  const groups: FacetGroup[] = [
    {
      param: "brand",
      label: labels.brand,
      display: "checkbox",
      options: options(facets.brand_handle, filters.brands, (h) => brandName.get(h) ?? h),
    },
  ];
  for (const def of definitions) {
    const valueLabel = (value: string) => {
      if (def.type === "boolean") return value === "true" ? labels.yes : labels.no;
      const option = def.options?.find((o) => o.value === value);
      // no option label: display case ("ip" -> "IP"), never the raw key (issue 765)
      const text =
        localLabel(option?.label, locale) ||
        (def.type === "enum" || def.type === "enum_multi" ? enumDisplay(value) : value);
      return def.unit && def.type === "number" ? `${text} ${def.unit}` : text;
    };
    groups.push({
      param: ATTR_PARAM + def.key,
      label: attributeName(def, locale),
      display: def.display === "chip" ? "chip" : "checkbox",
      options: options(facets[`attrs.${def.key}`], filters.attrs[def.key] ?? [], valueLabel),
    });
  }
  return groups.filter((g) => g.options.length > 0);
}
