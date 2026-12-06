import type { ProductDetail, SpecRow } from "./product-detail.ts";

// Product page content cards (T-03 198:3558, 198:3479, 198:3810, 198:3485; issue 904).
// One rule for all of them: a card or a field shows only when the product's own data backs it.
// Nothing here has a default, a placeholder or a shop-wide promise.

/** The shop's own notes on a product, from product `metadata`. Empty lists and nulls = not written. */
export interface ProductContent {
  /** `metadata.pros` */
  pros: string[];
  /** `metadata.cons` */
  cons: string[];
  /** `metadata.best_for` */
  bestFor: string[];
  /** `metadata.in_box` */
  inBox: string[];
  /** `metadata.summary_bn`: a short Bangla summary, shown in every locale. */
  summaryBn: string | null;
  /** `metadata.compare_with`: handles of products to compare with (the page links only those that exist). */
  compareHandles: string[];
  /** `metadata.spec_pdf`: the spec sheet, only an https link to a .pdf file. */
  specPdf: string | null;
}

/** Most products linked under "Compare with" (198:3594 draws three). */
export const COMPARE_LIMIT = 3;
/** Rows in the At a glance box. */
const GLANCE_SPECS = 4;
const GLANCE_FEATURES = 3;

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.map(text).filter((s): s is string => s !== null) : [];

/** An https link to a .pdf file, or null: the link says "PDF", so anything else is not shown. */
export function specPdfUrl(v: unknown): string | null {
  const raw = text(v);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && /\.pdf$/i.test(url.pathname) ? url.href : null;
  } catch {
    return null;
  }
}

export function productContent(
  metadata: Record<string, unknown> | null | undefined,
): ProductContent {
  const meta = metadata ?? {};
  return {
    pros: list(meta.pros),
    cons: list(meta.cons),
    bestFor: list(meta.best_for),
    inBox: list(meta.in_box),
    summaryBn: text(meta.summary_bn),
    compareHandles: [...new Set(list(meta.compare_with))].slice(0, COMPARE_LIMIT),
    specPdf: specPdfUrl(meta.spec_pdf),
  };
}

/**
 * Whether the Our take card renders: the shop wrote at least one note, or a product to compare
 * with exists (`compareCount` = the linked products that were found). The warranty months alone
 * do not make a card: they have their own card and tab.
 */
export function hasOurTake(c: ProductContent, compareCount: number): boolean {
  return Boolean(
    c.pros.length ||
    c.cons.length ||
    c.bestFor.length ||
    c.inBox.length ||
    c.summaryBn ||
    compareCount > 0,
  );
}

/**
 * The At a glance box: the first spec rows (typed attributes, then key specs), or with no specs
 * the first key features. Null = no box.
 */
export function atAGlance(
  p: Pick<ProductDetail, "specs" | "features">,
): { specs: SpecRow[] } | { features: string[] } | null {
  if (p.specs.length) return { specs: p.specs.slice(0, GLANCE_SPECS) };
  if (p.features.length) return { features: p.features.slice(0, GLANCE_FEATURES) };
  return null;
}
