import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { backInStockWorkflow } from "../workflows/demand/back-in-stock";

/**
 * Stock went up (a level was created or edited, or a reservation was released by a cancel):
 * hand the waiting "notify me" alerts of the affected variants to the email provider (#324).
 */
export default async function demandBackInStock({
  event,
  container,
}: SubscriberArgs<{ id: string }>) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const entity = event.name.startsWith("reservation-item") ? "reservation_item" : "inventory_level";
  const { data } = await query.graph({
    entity,
    fields: ["inventory_item_id"],
    filters: { id: event.data.id },
    withDeleted: true, // a released reservation is soft-deleted
  });
  const itemId = (data[0] as { inventory_item_id?: string } | undefined)?.inventory_item_id;
  if (!itemId) return;
  const { data: items } = await query.graph({
    entity: "inventory_item",
    fields: ["variants.id"],
    filters: { id: itemId },
  });
  const variantIds = (
    (items[0] as { variants?: { id: string }[] } | undefined)?.variants ?? []
  ).map((v) => v.id);
  if (variantIds.length)
    await backInStockWorkflow(container).run({ input: { variant_ids: variantIds } });
}

export const config: SubscriberConfig = {
  event: ["inventory-level.created", "inventory-level.updated", "reservation-item.deleted"],
};
