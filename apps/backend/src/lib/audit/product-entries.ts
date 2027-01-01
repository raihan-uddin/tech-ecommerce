import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { likeEscape } from "./export";

type ProductRow = {
  variants?: { id: string; inventory_items?: { inventory_item_id: string }[] | null }[] | null;
};

/** Entries kept under their own id that name the stock item they changed in `after`. */
const NAMES_STOCK_ITEM = ["stock_count", "expected_restock"];

/**
 * The audit log filter for everything recorded about one product (issue 2437): prices and sales are
 * kept under the variant's id, stock under the stock item's id or `<item>:<location>`.
 */
export async function productEntriesFilter(
  container: MedusaContainer,
  productId: string,
): Promise<Record<string, unknown>> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["variants.id", "variants.inventory_items.inventory_item_id"],
    filters: { id: productId },
  });
  const variants = (data[0] as ProductRow | undefined)?.variants ?? [];
  const items = [
    ...new Set(variants.flatMap((v) => (v.inventory_items ?? []).map((i) => i.inventory_item_id))),
  ];
  return {
    $or: [
      { entity_id: [productId, ...variants.map((v) => v.id), ...items] },
      ...items.map((id) => ({ entity_id: { $like: `${likeEscape(id)}:%` } })),
      ...(items.length
        ? [{ entity_type: NAMES_STOCK_ITEM, after: { inventory_item_id: { $in: items } } }]
        : []),
    ],
  };
}
