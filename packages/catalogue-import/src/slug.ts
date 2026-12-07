import { slugify } from "./text.ts";

/** Top-level paths the storefront owns (technical-seo-spec §2); a product may never take one. */
export const RESERVED_PATHS = ["brand", "bn", "price-list", "compare", "guides", "deals"];

export type SlugInput = {
  erp_id: number;
  name: string;
  brandName: string | null;
  modelNumber: string | null;
  /** ERP code when it is a real code (not a placeholder). */
  realCode: string | null;
};

export type SlugResult = { handle: string; base: string; suffix: "none" | "code" | "counter" };

/** brand + model number, or the product name when there is no model number. */
export function baseSlug(p: SlugInput): string {
  if (p.modelNumber) {
    const model = slugify(p.modelNumber);
    const brand = p.brandName ? slugify(p.brandName) : "";
    if (!brand || model === brand || model.startsWith(`${brand}-`)) return model;
    return `${brand}-${model}`;
  }
  return slugify(p.name);
}

/**
 * One unique handle per product (#63). Deterministic: products are processed in ERP id order.
 * Category handles and reserved paths win; a clashing product gets its ERP code as a suffix,
 * then a counter (-2, -3 …). Never an id or query string.
 */
export function assignHandles(
  products: SlugInput[],
  reserved: Iterable<string>,
): Map<number, SlugResult> {
  const taken = new Set<string>([...reserved, ...RESERVED_PATHS]);
  const out = new Map<number, SlugResult>();
  for (const p of [...products].sort((a, b) => a.erp_id - b.erp_id)) {
    const base = baseSlug(p) || slugify(p.realCode ?? "") || "product";
    let handle = base;
    let suffix: SlugResult["suffix"] = "none";
    if (taken.has(handle)) {
      const code = p.realCode ? slugify(p.realCode) : "";
      if (code && !base.includes(code) && !taken.has(`${base}-${code}`)) {
        handle = `${base}-${code}`;
        suffix = "code";
      } else {
        let n = 2;
        while (taken.has(`${base}-${n}`)) n++;
        handle = `${base}-${n}`;
        suffix = "counter";
      }
    }
    taken.add(handle);
    out.set(p.erp_id, { handle, base, suffix });
  }
  return out;
}
