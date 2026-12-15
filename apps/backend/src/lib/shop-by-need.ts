import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";

/**
 * Server-side check on the `shop_by_need` setting beyond its shape (issue 1271): every tile must
 * link to a product category that exists, so the home page never gets a tile it has to drop.
 * Returns what to tell staff, or null.
 */
export async function needTileCategoryProblem(
  container: MedusaContainer,
  tiles: { category: string }[] | undefined,
): Promise<string | null> {
  if (!tiles?.length) return null;
  const handles = [...new Set(tiles.map((t) => t.category))];
  const found = await container
    .resolve(Modules.PRODUCT)
    .listProductCategories({ handle: handles }, { select: ["handle"], take: handles.length });
  const known = new Set(found.map((c) => c.handle));
  const i = tiles.findIndex((t) => !known.has(t.category));
  return i < 0 ? null : `tiles.${i}.category: no category with the handle "${tiles[i]!.category}"`;
}
