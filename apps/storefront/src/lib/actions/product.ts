"use server";

import { formatNumber } from "@technova/ui";
import { getTranslations } from "next-intl/server";
import { toProductDetail } from "../catalog/product-detail.ts";
import { getProduct } from "../data/products.ts";
import { getReviews } from "../data/reviews.ts";
import { READ_LIMIT_MS, withReadLimit } from "../read-limit.ts";
import { ratedSummary } from "../reviews.ts";

/** Photos, and the low-stock cap, for a quick view that has just opened. */
export interface QuickViewFacts {
  images: string[];
  /** Units left when stock is low. Absent otherwise: the stepper keeps the card's cap. */
  max?: number;
  /**
   * The product page's star rating (issue 849), with its accessible label in the shopper's
   * language. Absent when no approved review has a rating.
   */
  rating?: { average: number; count: number; label: string };
  /** The brand's name and the SKU, as the product page shows them (F-11 chip and SKU line). */
  brand?: string;
  sku?: string;
}

/**
 * A product's photos for the quick view gallery (F-11 252:44634; issue 849): the same list, by
 * the same rules, as its product page (cached with it). Listing cards only carry the first one.
 * `max` is the same low-stock count, so a card built from the search index (which has no unit
 * count) still stops the stepper at the stock (issue 1049).
 */
export async function productPhotos(handle: string, locale?: string): Promise<QuickViewFacts> {
  return withReadLimit(READ_LIMIT_MS, () => photos(handle, locale)); // only reads
}

async function photos(handle: string, locale?: string): Promise<QuickViewFacts> {
  const empty: QuickViewFacts = { images: [] };
  if (typeof handle !== "string" || !handle || handle.length > 200) return empty;
  try {
    const record = await getProduct(handle);
    if (!record) return empty;
    const detail = toProductDetail(record, "en");
    // The rating is an extra: if the reviews cannot be read, the photos still come back.
    const rated = ratedSummary((await getReviews(record.id, handle).catch(() => null))?.summary);
    const rating = rated
      ? {
          ...rated,
          label: (
            await getTranslations({ locale: locale === "bn" ? "bn" : "en", namespace: "reviews" })
          )("ratedCount", {
            value: rated.average.toFixed(1),
            count: rated.count,
            n: formatNumber(rated.count),
          }),
        }
      : undefined;
    return {
      images: detail.images,
      ...(detail.quantity !== undefined ? { max: detail.quantity } : {}),
      ...(rating ? { rating } : {}),
      ...(detail.brand?.name ? { brand: detail.brand.name } : {}),
      ...(detail.sku ? { sku: detail.sku } : {}),
    };
  } catch {
    // Backend down or erroring: the quick view keeps the card's photo and cap.
    return empty;
  }
}
