import type { CardProduct } from "./products.ts";

// Frequently Bought Together (T-03 198:3820, issue 907): the products staff listed under
// "Frequently bought together" in admin (`metadata.bought_with`). There is no order history, so
// nothing is picked automatically: no list, no card.

/** One row of the card: a product that can go in the cart in one tap, as it is. */
export interface BundleItem {
  id: string;
  variantId: string;
  title: string;
  path: string;
  image: string | null;
  price: number;
  perMetre: boolean;
}

const SELLABLE = new Set(["in_stock", "low_stock"]);

/**
 * The listed products that one "Add all" can really add: one variant (no option to choose), a
 * price (not call for price), in stock, not discontinued, sold from one unit (a cable with a
 * minimum length is bought on its own page), and not the product itself. In the
 * order staff listed them. A product the shop cannot sell now is left out, not shown greyed.
 */
export function bundleItems(listed: readonly CardProduct[], currentId: string): BundleItem[] {
  const seen = new Set<string>([currentId]);
  const out: BundleItem[] = [];
  for (const p of listed) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    if (!p.variantId || p.price === null || !Number.isFinite(p.price)) continue;
    if (!p.stock || !SELLABLE.has(p.stock) || p.discontinued || p.minQuantity) continue;
    out.push({
      id: p.id,
      variantId: p.variantId,
      title: p.title,
      path: p.path,
      image: p.image,
      price: p.price,
      perMetre: p.perMetre,
    });
  }
  return out;
}

/** The bundle total: the product itself plus each ticked row, one of each (one metre of cable). */
export function bundleTotal(ownPrice: number, rows: readonly { price: number }[]): number {
  return rows.reduce((sum, r) => sum + r.price, ownPrice);
}
