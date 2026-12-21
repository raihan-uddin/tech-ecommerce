// Compare products (issue 193): the shopper's list of up to 4 product ids lives in the browser
// (localStorage `tn_compare`); the page itself is built from `/compare?ids=a,b,c`, so a shared
// link shows the same comparison. Nothing is sent anywhere until the page is opened.

export const COMPARE_KEY = "tn_compare";
export const COMPARE_MAX = 4;

const SAFE_ID = /^[a-zA-Z0-9_-]{1,64}$/;

const clean = (ids: readonly unknown[]): string[] =>
  [...new Set(ids.filter((x): x is string => typeof x === "string" && SAFE_ID.test(x)))].slice(
    0,
    COMPARE_MAX,
  );

/** `?ids=a,b,c` (or a repeated `ids`): unique safe ids, at most `COMPARE_MAX`. */
export function parseCompareIds(raw: string | string[] | undefined): string[] {
  const parts = (Array.isArray(raw) ? raw : [raw ?? ""]).flatMap((v) => v.split(","));
  return clean(parts.map((p) => p.trim()));
}

/** The stored list (JSON array); anything else is empty. */
export function parseStoredCompare(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    return Array.isArray(data) ? clean(data) : [];
  } catch {
    return [];
  }
}

/** The list after a tap: `id` added last, or removed. `null` when full (or not a valid id). */
export function toggleCompare(list: readonly string[], id: string): string[] | null {
  if (list.includes(id)) return list.filter((x) => x !== id);
  if (!SAFE_ID.test(id) || list.length >= COMPARE_MAX) return null;
  return [...list, id];
}

/** The page's path for a list (locale-free): `/compare?ids=a,b`, or `/compare` when empty. */
export function comparePath(ids: readonly string[]): string {
  return ids.length ? `/compare?ids=${ids.join(",")}` : "/compare";
}

/**
 * The compare tray's warning (issue 152): two or more products with no category in common, so
 * the comparison mixes product types. One product, or one with no category, never warns.
 */
export function mixesCategories(categoryIds: readonly (readonly string[])[]): boolean {
  const known = categoryIds.filter((ids) => ids.length);
  if (known.length < 2) return false;
  return !known[0]!.some((id) => known.every((ids) => ids.includes(id)));
}

/**
 * The list without the ids that were `asked` for and not `found` (a product the shop no longer
 * has), in order. Ids added since the lookup are kept (issue 152).
 */
export function withoutUnknown(
  list: readonly string[],
  asked: readonly string[],
  found: readonly string[],
): string[] {
  return list.filter((id) => !asked.includes(id) || found.includes(id));
}

export interface CompareRow {
  label: string;
  /** One value per product, `null` when that product does not state it. */
  values: (string | null)[];
  /** The values are not all the same (highlighted; kept when "differences only" is on). */
  differs: boolean;
}

const norm = (v: string | null) => (v ?? "").trim().toLowerCase();

/**
 * Spec rows for the table: every label any product has, in the order they first appear (the
 * first product's order, then new labels of the next ones), with each product's value. Labels in
 * `exclude` (any case) are left out: the table's own rows (Brand, Warranty…) and the model,
 * which the product's name already shows, so no row appears twice (issue 193).
 */
export function specTable(
  columns: readonly { label: string; value: string }[][],
  exclude: readonly string[] = [],
): CompareRow[] {
  const skip = new Set(exclude.map((l) => l.trim().toLowerCase()));
  const labels: string[] = [];
  const byLabel = columns.map((rows) => {
    const map = new Map<string, string>();
    for (const { label, value } of rows) {
      const key = label.trim().toLowerCase();
      if (skip.has(key)) continue;
      if (!map.has(key)) map.set(key, value);
      if (!labels.some((l) => l.toLowerCase() === key)) labels.push(label.trim());
    }
    return map;
  });
  return labels.map((label) =>
    compareRow(
      label,
      byLabel.map((m) => m.get(label.toLowerCase()) ?? null),
    ),
  );
}

/** One row with its `differs` flag (only with two or more products). */
export function compareRow(label: string, values: (string | null)[]): CompareRow {
  const differs = values.length > 1 && new Set(values.map(norm)).size > 1;
  return { label, values, differs };
}
