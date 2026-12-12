import { isLeaf, type CategoryConfig } from "./category.ts";

/** Product-owner decisions for one ERP row (`clients/<id>/import/overrides.csv`). No prices. */
export type ProductOverride = {
  exclude?: true;
  discontinued?: true;
  /**
   * Sold as call for price even with an ERP cash price: the price is wrong for how the item is
   * sold (issue 840: per-metre prices on cables listed as whole items).
   */
  call_for_price?: true;
  /** A leaf category handle from categories.csv. */
  category?: string;
  /**
   * The product name the store shows, instead of the ERP or research name (issue 840: ERP names
   * such as "14/76 FT CABLE"). Without a model number the handle is built from the name too.
   * It takes effect only when the backend loader first creates the product: the loader never
   * renames an existing product, so on an installed store rename in admin (the slug-change 301
   * applies there).
   */
  name?: string;
  /** The corrected model number (MPN). The SKU keeps the ERP code. */
  model_number?: string;
};

export class OverrideError extends Error {
  override name = "OverrideError";
}

const FIELDS = [
  "exclude",
  "discontinued",
  "call_for_price",
  "category",
  "name",
  "model_number",
] as const;

/** Longest store name an override may set (the product page title and cards stay readable). */
export const NAME_MAX = 120;

/**
 * Parse overrides.csv (`erp_id,field,value,reason`). Fails on anything it cannot apply exactly:
 * an unknown field, a category that is not a leaf, a field given twice, a missing reason, or an
 * ERP id not in the extract (a stale override).
 */
export function loadOverrides(
  rows: Record<string, string>[],
  categories: CategoryConfig,
  erpIds: Set<number>,
  file = "overrides.csv",
): Map<number, ProductOverride> {
  const out = new Map<number, ProductOverride>();
  rows.forEach((row, i) => {
    const where = `${file} line ${i + 2}`;
    const id = Number(row.erp_id);
    const field = row.field?.trim() as (typeof FIELDS)[number];
    const value = row.value?.trim() ?? "";
    if (!Number.isInteger(id) || !erpIds.has(id))
      throw new OverrideError(`${where}: ERP id "${row.erp_id}" is not in the ERP extract`);
    if (!FIELDS.includes(field)) throw new OverrideError(`${where}: unknown field "${row.field}"`);
    if (!row.reason?.trim()) throw new OverrideError(`${where}: a reason is required`);
    const o = out.get(id) ?? {};
    if (o[field] !== undefined) throw new OverrideError(`${where}: ${field} given twice for ${id}`);
    if (field === "exclude" || field === "discontinued" || field === "call_for_price") {
      if (value !== "yes") throw new OverrideError(`${where}: ${field} takes "yes"`);
      o[field] = true;
    } else if (field === "category") {
      if (!categories.tree.has(value) || !isLeaf(categories, value))
        throw new OverrideError(`${where}: "${value}" is not a leaf category`);
      o.category = value;
    } else if (field === "name") {
      if (!value) throw new OverrideError(`${where}: name is empty`);
      if (value.length > NAME_MAX)
        throw new OverrideError(`${where}: name is longer than ${NAME_MAX} characters`);
      o.name = value;
    } else {
      if (!value) throw new OverrideError(`${where}: model_number is empty`);
      o.model_number = value;
    }
    out.set(id, o);
  });
  return out;
}

/**
 * Lay override files over each other, the shared catalogue's first and the client's own last:
 * a later file wins field by field, and the other fields of that product are kept.
 */
export function layerOverrides(
  layers: Map<number, ProductOverride>[],
): Map<number, ProductOverride> {
  const out = new Map<number, ProductOverride>();
  for (const layer of layers) {
    for (const [id, o] of layer) out.set(id, { ...out.get(id), ...o });
  }
  return out;
}
