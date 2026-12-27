import "server-only";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";
import { isMedusaUnavailable } from "../unavailable.ts";

// Facet labels for listings (#155, #156). Brand names come from GET /store/brands; spec facets
// from GET /store/categories/:handle/facets (modules-and-apis §1.3, #712): `is_facet` attributes
// in rank order; brand, price and stock are generic and not in the list. A missing route (before
// #712 is deployed) or an unknown category means brand + availability facets only.

export type L10nLabel = { en?: string; bn?: string };

export interface FacetDefinition {
  /** Attribute key: the index field is `attrs.<key>`. */
  key: string;
  label: L10nLabel;
  type: "enum" | "enum_multi" | "number" | "boolean" | "text";
  unit?: string | null;
  /** enum / enum_multi: allowed values with their labels. */
  options?: { value: string; label?: L10nLabel | null }[] | null;
  /** "chip" = pill chips in the sidebar (T-02 198:1978); anything else is checkbox rows. */
  display: "checkbox" | "range" | "chip";
}

export interface Brand {
  name: string;
  handle: string;
  /** Shown on the brand page when the admin filled it in. */
  description?: L10nLabel | null;
  /** Admin upload. Rendered only when `brandLogoSrc` accepts it. */
  logo_url?: string | null;
  /**
   * The brand page's own text (issue 164): `bottom_heading`, `bottom_text`, `faqs` and the SEO
   * overrides, the same keys and read rules as a category's metadata.
   */
  content?: Record<string, unknown> | null;
}

/** Active brands (handle → name). Throws when Medusa is down: for a page that is a 404 without its brand. */
export async function readBrands(): Promise<Brand[]> {
  const res = await storeGet<{ brands: Brand[] }>("/store/brands", {
    query: { limit: 200 },
    tags: [tags.catalog],
  });
  return res?.brands ?? [];
}

/** Active brands, or an empty list when Medusa is down. */
export async function listBrands(): Promise<Brand[]> {
  try {
    return await readBrands();
  } catch (err) {
    if (isMedusaUnavailable(err)) return [];
    throw err;
  }
}

export interface CategoryMeta {
  facets: FacetDefinition[];
  /** Latest real variant price `updated_at` across the category and its sub-categories, or null. */
  pricesUpdatedAt: string | null;
}

/**
 * The category's facet attributes in display order plus its real latest price-change timestamp
 * (issue 976). Tagged with `listing` so price updates revalidate the static category page.
 */
export async function getCategoryMeta(handle: string): Promise<CategoryMeta> {
  try {
    const res = await storeGet<{
      category: unknown;
      facets: FacetDefinition[];
      prices_updated_at?: string | null;
    }>(`/store/categories/${encodeURIComponent(handle)}/facets`, {
      tags: [tags.listing, tags.category(handle)],
    });
    return {
      facets: res?.facets ?? [],
      pricesUpdatedAt: typeof res?.prices_updated_at === "string" ? res.prices_updated_at : null,
    };
  } catch (err) {
    if (isMedusaUnavailable(err)) return { facets: [], pricesUpdatedAt: null };
    throw err;
  }
}

/** The category's facet attributes in display order; [] until the route exists. */
export async function getCategoryFacets(handle: string): Promise<FacetDefinition[]> {
  return (await getCategoryMeta(handle)).facets;
}
