import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { StaffAccess } from "../../modules/staff-rbac/service";
import { can } from "../rbac/guard";
import { likeEscape } from "./export";

type ProductRow = {
  variants?: { id: string; inventory_items?: { inventory_item_id: string }[] | null }[] | null;
};

/** Entries kept under their own id that name the stock item they changed in `after`. */
const NAMES_STOCK_ITEM = ["stock_count", "expected_restock"];

/**
 * The audit log filter for everything recorded about one product (issue 2437): prices and sales are
 * kept under the variant's id, stock under the stock item's id or `<item>:<location>`. Without
 * `cost.view` the cost changes are left out whole: the response filter would only empty them, and
 * that a cost changed, and when, is for `cost.view` too.
 */
export async function productEntriesFilter(
  container: MedusaContainer,
  access: StaffAccess,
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
  const about = {
    $or: [
      { entity_id: [productId, ...variants.map((v) => v.id), ...items] },
      ...items.map((id) => ({ entity_id: { $like: `${likeEscape(id)}:%` } })),
      ...(items.length
        ? [{ entity_type: NAMES_STOCK_ITEM, after: { inventory_item_id: { $in: items } } }]
        : []),
    ],
  };
  return can(access, "cost.view")
    ? about
    : { $and: [about, { $not: { action: { $like: "cost.%" } } }] };
}
