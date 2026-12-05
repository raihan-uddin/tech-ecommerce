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
export const PRICE_MIN = "price_min";
export const PRICE_MAX = "price_max";
/** The applied-filter chip of the price range (`withoutValue` drops both ends). */
export const PRICE_PARAM = "price";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
/** Whole taka, up to 9 digits; anything else is no limit. */
const amount = (v: string | undefined) => (v && /^\d{1,9}$/.test(v) ? Number(v) : undefined);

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
  const min = amount(one(params[PRICE_MIN]));
  const max = amount(one(params[PRICE_MAX]));
  // An upside-down range is ignored rather than guessed at.
  const valid = !(min !== undefined && max !== undefined && min > max);
  const price = {
    ...(valid && min !== undefined ? { min } : {}),
    ...(valid && max !== undefined ? { max } : {}),
  };
  return { brands, attrs, ...(Object.keys(price).length ? { price } : {}) };
}

export function hasFilters(f: ListingFilters): boolean {
  return f.brands.length > 0 || Object.keys(f.attrs).length > 0 || !!f.price;
}

/** The filters as query entries (repeated keys), for links and hidden form fields. */
export function filterEntries(f: ListingFilters): [string, string][] {
  return [
    ...f.brands.map((b): [string, string] => ["brand", b]),
    ...Object.entries(f.attrs).flatMap(([k, vs]) =>
      vs.map((v): [string, string] => [ATTR_PARAM + k, v]),
    ),
    ...(f.price?.min !== undefined ? [[PRICE_MIN, String(f.price.min)] as [string, string]] : []),
    ...(f.price?.max !== undefined ? [[PRICE_MAX, String(f.price.max)] as [string, string]] : []),
  ];
}

/** Filters without one value (the applied-filter chip's "remove" link). */
export function withoutValue(f: ListingFilters, param: string, value: string): ListingFilters {
  if (param === PRICE_PARAM) return { brands: f.brands, attrs: f.attrs };
  if (param === "brand") return { ...f, brands: f.brands.filter((b) => b !== value) };
  const key = param.slice(ATTR_PARAM.length);
  const rest = (f.attrs[key] ?? []).filter((v) => v !== value);
  const attrs = { ...f.attrs };
  if (rest.length) attrs[key] = rest;
  else delete attrs[key];
  return { ...f, attrs };
}
