import "server-only";
import { unstable_rethrow } from "next/navigation";
import { routing } from "../../i18n/routing.ts";
import { pickPanelPhotos } from "../catalog/auth-panel.ts";
import {
  buildCategoryTree,
  categoryProductCounts,
  descendantIds,
  tabCategories,
} from "../catalog/categories.ts";
import { listCategories } from "./categories.ts";
import { listProductsForSitemap } from "./products.ts";

/**
 * The sign-in panel's product photos (`pickPanelPhotos`), from the cached catalogue (catalog tag)
 * and the home page's category strip. Nothing when the backend cannot be read: the panel then
 * shows its text only.
 */
export async function getPanelPhotos(): Promise<string[]> {
  try {
    const [categories, products] = await Promise.all([listCategories(), listProductsForSitemap()]);
    const counts = categoryProductCounts(
      categories,
      products.map((p) => (p.categories ?? []).map((c) => c.id)),
    );
    const tiles = tabCategories(buildCategoryTree(categories, routing.defaultLocale), counts);
    return pickPanelPhotos(
      products,
      tiles.map((t) => descendantIds(categories, t.id)),
    );
  } catch (err) {
    unstable_rethrow(err);
    console.error("sign-in panel photos failed", err);
    return [];
  }
}
