import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { REORDER_POINT_MODULE } from "../modules/reorder-point";
import type ReorderPointModuleService from "../modules/reorder-point/service";

/**
 * Reorder points have no foreign key to the product or stock location modules (issue 316), so
 * the points of a deleted variant, product or stock location are soft-deleted here: they would
 * otherwise stay in the table, and a location's point would never be reached or shown again. A
 * variant removed through a product update sends no event: the daily `reorder-report` job clears it.
 */
export default async function reorderPointCleanup({
  event: { name, data },
  container,
}: SubscriberArgs<{ id: string | string[] }>) {
  const ids = [data?.id].flat().filter((id): id is string => typeof id === "string" && !!id);
  if (!ids.length) return;
  try {
    let filter: { variant_id: string[] } | { location_id: string[] };
    if (name === "product.deleted") {
      const variants = await container
        .resolve(Modules.PRODUCT)
        .listProductVariants({ product_id: ids }, { select: ["id"], withDeleted: true });
      filter = { variant_id: variants.map((v) => v.id) };
    } else if (name === "product-variant.deleted") {
      filter = { variant_id: ids };
    } else {
      filter = { location_id: ids };
    }
    if (!Object.values(filter)[0]!.length) return;
    const points = container.resolve<ReorderPointModuleService>(REORDER_POINT_MODULE);
    const rows = await points.listReorderPoints(filter, { select: ["id"] });
    if (rows.length) await points.softDeleteReorderPoints(rows.map((r) => r.id));
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[stock] reorder point cleanup failed after ${name}: ${(err as Error).message}`);
  }
}

export const config: SubscriberConfig = {
  event: ["product-variant.deleted", "product.deleted", "stock_location.stock-location.deleted"],
};
