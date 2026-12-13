import type { Logger } from "@medusajs/framework/types";
import { revalidateStorefront } from "./settings/revalidate";

/** The storefront route accepts at most 100 tags per call (apps/storefront/src/lib/revalidate.ts). */
const MAX_TAGS = 100;

/**
 * The storefront cache tags to drop after a bulk content import (import-page-content): the
 * listings and the shared catalogue (brand list and brand text, category tree, product index),
 * each written product's page and each written category's page. In calls of at most 100 tags;
 * `listing` and `catalog` go in the first.
 */
export function importRevalidationBatches(written: {
  productHandles: readonly string[];
  categoryHandles: readonly string[];
}): string[][] {
  const tags = [
    ...new Set([
      "listing",
      "catalog",
      ...written.productHandles.map((h) => `product:${h}`),
      ...written.categoryHandles.map((h) => `category:${h}`),
    ]),
  ];
  const batches: string[][] = [];
  for (let i = 0; i < tags.length; i += MAX_TAGS) batches.push(tags.slice(i, i + MAX_TAGS));
  return batches;
}

/**
 * Drops the storefront cache once, at the end of an import, so the new text shows without
 * waiting for the 10-minute safety net (best effort, like every revalidation). Returns how many
 * calls the storefront accepted.
 */
export async function revalidateAfterImport(
  written: { productHandles: readonly string[]; categoryHandles: readonly string[] },
  logger: Logger,
  send: typeof revalidateStorefront = revalidateStorefront,
): Promise<number> {
  let ok = 0;
  for (const tags of importRevalidationBatches(written)) {
    if (await send(tags, logger)) ok++;
  }
  return ok;
}
