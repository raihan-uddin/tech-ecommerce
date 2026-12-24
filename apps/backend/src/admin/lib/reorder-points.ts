// Reorder points (issue 316): what GET /admin/products/:id/reorder-points returns, and the
// widget's boxes.

export type ReorderPoint = { variant_id: string; location_id: string | null; quantity: number };
export type ProductReorderPoints = {
  variants: { id: string; title: string | null; sku: string | null }[];
  locations: { id: string; name: string; editable: boolean }[];
  all_locations_editable: boolean;
  reorder_points: ReorderPoint[];
};

/** The key of one box: a variant and a location ("" = all locations). */
export const cellKey = (variantId: string, locationId: string | null) =>
  `${variantId}|${locationId ?? ""}`;

/** The saved points as box texts. */
export function savedTexts(points: ReorderPoint[]): Record<string, string> {
  return Object.fromEntries(
    points.map((p) => [cellKey(p.variant_id, p.location_id), String(p.quantity)]),
  );
}

/** A box's text: empty = no point (null); else a whole number from 0 to 1,000,000. */
export function pointText(text: string): { ok: boolean; value: number | null } {
  const s = text.trim();
  if (s === "") return { ok: true, value: null };
  if (!/^\d{1,7}$/.test(s)) return { ok: false, value: null };
  const n = Number(s);
  return n <= 1_000_000 ? { ok: true, value: n } : { ok: false, value: null };
}

/**
 * The boxes whose value differs from the saved one, as bodies for POST /admin/reorder-points;
 * null when any changed box is not a valid quantity.
 */
export function changedPoints(
  saved: Record<string, string>,
  draft: Record<string, string>,
): { variant_id: string; location_id: string | null; quantity: number | null }[] | null {
  const out = [];
  for (const [key, text] of Object.entries(draft)) {
    const value = pointText(text);
    const before = pointText(saved[key] ?? "").value;
    if (value.ok && value.value === before) continue;
    if (!value.ok) return null;
    const [variant_id, location] = key.split("|") as [string, string];
    out.push({ variant_id, location_id: location || null, quantity: value.value });
  }
  return out;
}
