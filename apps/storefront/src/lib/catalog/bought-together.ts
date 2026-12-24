import type { CardProduct } from "./products.ts";

// Frequently Bought Together (T-03 198:3820, issue 907): the products staff listed under
// "Frequently bought together" in admin (`metadata.bought_with`). There is no order history, so
// nothing is picked automatically: no list, no card.

/**
 * One row of the card: a product that can go in the cart in one tap, as it is, or one that is out
 * of stock now (`outOfStock`: shown unticked and disabled, never added or counted; issue 175).
 */
export interface BundleItem {
  id: string;
  variantId: string;
  title: string;
  path: string;
  image: string | null;
  price: number;
  perMetre: boolean;
  outOfStock?: true;
}

const SHOWN = new Set(["in_stock", "low_stock", "out_of_stock"]);

/**
 * The listed products that one "Add all" could add: one variant (no option to choose), a
 * price (not call for price), a known stock state, not discontinued, sold from one unit (a cable
 * with a minimum length is bought on its own page), and not the product itself. In the
 * order staff listed them. One that is out of stock stays in the list, marked `outOfStock`
 * (issue 175); anything else the shop cannot sell this way is left out.
 */
export function bundleItems(listed: readonly CardProduct[], currentId: string): BundleItem[] {
  const seen = new Set<string>([currentId]);
  const out: BundleItem[] = [];
  for (const p of listed) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    if (!p.variantId || p.price === null || !Number.isFinite(p.price)) continue;
    if (!p.stock || !SHOWN.has(p.stock) || p.discontinued || p.minQuantity) continue;
    out.push({
      id: p.id,
      variantId: p.variantId,
      title: p.title,
      path: p.path,
      image: p.image,
      price: p.price,
      perMetre: p.perMetre,
      ...(p.stock === "out_of_stock" ? { outOfStock: true as const } : {}),
    });
  }
  return out;
}

/** The bundle total: the product itself plus each ticked row, one of each (one metre of cable). */
export function bundleTotal(ownPrice: number, rows: readonly { price: number }[]): number {
  return rows.reduce((sum, r) => sum + r.price, ownPrice);
}
