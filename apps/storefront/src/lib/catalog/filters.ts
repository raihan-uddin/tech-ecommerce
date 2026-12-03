import { ATTR_KEY, type ListingFilters } from "./meili.ts";

// Facet filters in the URL (#156, #159): `?brand=dahua&brand=uniview&attr_resolution_mp=4`.
// Only allowlisted keys and well-formed values are read; anything else is ignored and never
// echoed back into links. Any filter makes the page `noindex,follow` (technical-seo-spec §5).

type Params = Record<string, string | string[] | undefined>;

const BRAND = /^[a-z0-9][a-z0-9-]{0,79}$/;
const MAX_VALUES = 20;
const MAX_VALUE_LENGTH = 80;

const all = (v: string | string[] | undefined) =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];
const unique = (xs: string[]) => [...new Set(xs)].slice(0, MAX_VALUES);

export const ATTR_PARAM = "attr_";

/** Filters from the query string. `attrKeys` = the category's facet attributes (definitions). */
export function parseFilters(params: Params, attrKeys: readonly string[] = []): ListingFilters {
  const brands = unique(all(params.brand).filter((b) => BRAND.test(b)));
  const attrs: Record<string, string[]> = {};
  for (const key of attrKeys) {
    if (!ATTR_KEY.test(key)) continue;
    const values = unique(
      all(params[ATTR_PARAM + key])
        .map((v) => v.trim())
        .filter((v) => v && v.length <= MAX_VALUE_LENGTH),
    );
    if (values.length) attrs[key] = values;
  }
  return { brands, attrs };
}

export function hasFilters(f: ListingFilters): boolean {
  return f.brands.length > 0 || Object.keys(f.attrs).length > 0;
}

/** The filters as query entries (repeated keys), for links and hidden form fields. */
export function filterEntries(f: ListingFilters): [string, string][] {
  return [
    ...f.brands.map((b): [string, string] => ["brand", b]),
    ...Object.entries(f.attrs).flatMap(([k, vs]) =>
      vs.map((v): [string, string] => [ATTR_PARAM + k, v]),
    ),
  ];
}

/** Filters without one value (the applied-filter chip's "remove" link). */
export function withoutValue(f: ListingFilters, param: string, value: string): ListingFilters {
  if (param === "brand") return { ...f, brands: f.brands.filter((b) => b !== value) };
  const key = param.slice(ATTR_PARAM.length);
  const rest = (f.attrs[key] ?? []).filter((v) => v !== value);
  const attrs = { ...f.attrs };
  if (rest.length) attrs[key] = rest;
  else delete attrs[key];
  return { ...f, attrs };
}
