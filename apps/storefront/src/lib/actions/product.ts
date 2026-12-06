"use server";

import { toProductDetail } from "../catalog/product-detail.ts";
import { getProduct } from "../data/products.ts";

/** Photos, and the low-stock cap, for a quick view that has just opened. */
export interface QuickViewFacts {
  images: string[];
  /** Units left when stock is low. Absent otherwise: the stepper keeps the card's cap. */
  max?: number;
}

/**
 * A product's photos for the quick view gallery (F-11 252:44634; issue 849): the same list, by
 * the same rules, as its product page (cached with it). Listing cards only carry the first one.
 * `max` is the same low-stock count, so a card built from the search index (which has no unit
 * count) still stops the stepper at the stock (issue 1049).
 */
export async function productPhotos(handle: string): Promise<QuickViewFacts> {
  const empty: QuickViewFacts = { images: [] };
  if (typeof handle !== "string" || !handle || handle.length > 200) return empty;
  try {
    const record = await getProduct(handle);
    if (!record) return empty;
    const detail = toProductDetail(record, "en");
    return {
      images: detail.images,
      ...(detail.quantity !== undefined ? { max: detail.quantity } : {}),
    };
  } catch {
    // Backend down or erroring: the quick view keeps the card's photo and cap.
    return empty;
  }
}
