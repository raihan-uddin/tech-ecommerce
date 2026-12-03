import "server-only";
import type { HttpTypes } from "@medusajs/types";
import { getRegion } from "./regions.ts";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

// Variants with their region price and stock; product text stays English at launch (HANDOFF §2).
// metadata: needs_photo, seo_noindex, key_specs (ADR 0008).
const PRODUCT_FIELDS =
  "id,handle,title,thumbnail,created_at,metadata,*variants.calculated_price,+variants.inventory_quantity,+variants.manage_inventory";

export interface ListProductsInput {
  limit?: number;
  offset?: number;
  /** Products in any of these categories (a parent category passes its children too). */
  categoryIds?: readonly string[];
}

export async function listProducts({ limit = 12, offset = 0, categoryIds }: ListProductsInput = {}) {
  const region = await getRegion();
  const res = await storeGet<HttpTypes.StoreProductListResponse>("/store/products", {
    query: {
      fields: PRODUCT_FIELDS,
      region_id: region.id,
      limit,
      offset,
      ...(categoryIds?.length ? { category_id: [...categoryIds] } : {}),
    },
    tags: [tags.listing],
  });
  return { products: res?.products ?? [], count: res?.count ?? 0 };
}

/** One product by handle, or null (caller calls notFound()). */
export async function getProduct(handle: string): Promise<HttpTypes.StoreProduct | null> {
  const region = await getRegion();
  const res = await storeGet<HttpTypes.StoreProductListResponse>("/store/products", {
    query: { handle, fields: PRODUCT_FIELDS, region_id: region.id, limit: 1 },
    tags: [tags.product(handle)],
  });
  return res?.products[0] ?? null;
}
