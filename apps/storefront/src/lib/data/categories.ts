import "server-only";
import type { HttpTypes } from "@medusajs/types";
import { storeGet } from "./store.ts";
import { tags } from "./tags.ts";

// metadata: icon, featured, name_bn, description_bn (set in Medusa admin).
// description: the category intro on its listing (client-written).
// updated_at: sitemap lastmod.
const CATEGORY_FIELDS =
  "id,name,handle,description,parent_category_id,rank,metadata,updated_at,*category_children";

export async function listCategories(): Promise<HttpTypes.StoreProductCategory[]> {
  const res = await storeGet<HttpTypes.StoreProductCategoryListResponse>(
    "/store/product-categories",
    {
      query: { fields: CATEGORY_FIELDS, limit: 500 },
      tags: [tags.listing],
    },
  );
  return res?.product_categories ?? [];
}

/** One category by handle, or null (caller calls notFound()). */
export async function getCategory(handle: string): Promise<HttpTypes.StoreProductCategory | null> {
  const res = await storeGet<HttpTypes.StoreProductCategoryListResponse>(
    "/store/product-categories",
    {
      query: { handle, fields: CATEGORY_FIELDS, limit: 1 },
      tags: [tags.category(handle)],
    },
  );
  return res?.product_categories[0] ?? null;
}
