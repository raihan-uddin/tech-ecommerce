import "server-only";
import { MedusaUnavailableError, storeGet } from "./store.ts";
import { tags } from "./tags.ts";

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
}

/** Active brands (handle → name), or an empty list when Medusa is down. */
export async function listBrands(): Promise<Brand[]> {
  try {
    const res = await storeGet<{ brands: Brand[] }>("/store/brands", {
      query: { limit: 200 },
      tags: [tags.listing],
    });
    return res?.brands ?? [];
  } catch (err) {
    if (err instanceof MedusaUnavailableError) return [];
    throw err;
  }
}

/** The category's facet attributes in display order; [] until the route exists. */
export async function getCategoryFacets(handle: string): Promise<FacetDefinition[]> {
  try {
    const res = await storeGet<{ category: string; facets: FacetDefinition[] }>(
      `/store/categories/${encodeURIComponent(handle)}/facets`,
      { tags: [tags.category(handle)] },
    );
    return res?.facets ?? [];
  } catch (err) {
    if (err instanceof MedusaUnavailableError) return [];
    throw err;
  }
}
