import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { saleUnitsOf } from "./store-sale-unit";

type Item = { id: string; variant_id?: string | null; metadata?: Record<string, unknown> | null };

/**
 * Writes `metadata.sale_unit = { sold_by, min, step }` on each line of a new order (issue 840),
 * so the order keeps saying "20 m" after staff change the variant. Only order lines: on a cart
 * line the metadata would stop Medusa merging a second add into the line. Never throws: this
 * runs after the payment is authorised, and a failure here must not undo the order; a line
 * without it shows the variant's setting of the day.
 */
export async function saveOrderSaleUnits(container: MedusaContainer, orderId: string) {
  try {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: ["items.id", "items.variant_id", "items.metadata"],
      filters: { id: orderId },
    });
    const items = ((data[0] as { items?: Item[] } | undefined)?.items ?? []).filter(
      (i): i is Item & { variant_id: string } => !!i?.variant_id,
    );
    if (!items.length) return;
    const units = await saleUnitsOf(container, [...new Set(items.map((i) => i.variant_id))]);
    const orders = container.resolve(Modules.ORDER);
    for (const item of items) {
      const sale_unit = units.get(item.variant_id);
      if (!sale_unit) continue;
      const metadata = { ...(item.metadata ?? {}), sale_unit };
      await orders.updateOrderLineItems(item.id, { metadata });
      // Reads show the order item's own metadata before the line's (Medusa's transformOrder),
      // so it goes on both.
      await orders.updateOrderItem({ item_id: item.id }, { metadata });
    }
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[sale-unit] not saved on order ${orderId}: ${(err as Error).message}`);
  }
}
