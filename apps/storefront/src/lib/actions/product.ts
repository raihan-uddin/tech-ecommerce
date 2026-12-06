"use server";

import { toProductDetail } from "../catalog/product-detail.ts";
import { getProduct } from "../data/products.ts";

/**
 * A product's photos for the quick view gallery (F-11 252:44634; issue 849): the same list, by
 * the same rules, as its product page (cached with it). Listing cards only carry the first one.
 */
export async function productPhotos(handle: string): Promise<string[]> {
  if (typeof handle !== "string" || !handle || handle.length > 200) return [];
  try {
    const record = await getProduct(handle);
    return record ? toProductDetail(record, "en").images : [];
  } catch {
    // Backend down or erroring: the quick view keeps the card's photo.
    return [];
  }
}
