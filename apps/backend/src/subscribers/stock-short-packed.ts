import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { withOrderMetadataLock } from "../lib/order-metadata";
import { openStockShort, STOCK_SHORT_SOLVED } from "../lib/stock-short";
import { markShortOrderWorkflow } from "../workflows/orders/mark-short-order";

type OrderRow = {
  metadata?: Record<string, unknown> | null;
  items?: ({
    title?: string | null;
    quantity: unknown;
    detail?: { fulfilled_quantity?: unknown } | null;
  } | null)[];
};

/** The products that were missing on a paid order are packed: that is solved (issue 2169). */
export default async function stockShortPacked({
  event: { data },
  container,
}: SubscriberArgs<{ order_id: string }>) {
  const { data: orders } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["metadata", "items.title", "items.quantity", "items.detail.fulfilled_quantity"],
    filters: { id: data.order_id },
  });
  const order = orders[0] as unknown as OrderRow | undefined;
  const missing = new Set(openStockShort(order?.metadata).map((m) => m.title));
  if (!missing.size) return;
  const toPack = (order!.items ?? []).some(
    (i) =>
      i &&
      missing.has(i.title ?? "") &&
      Number(i.detail?.fulfilled_quantity ?? 0) < Number(i.quantity),
  );
  if (toPack) return;
  await withOrderMetadataLock(container, data.order_id, () =>
    markShortOrderWorkflow(container).run({
      input: {
        order_id: data.order_id,
        actor: { user_id: null, role: null },
        mark: STOCK_SHORT_SOLVED,
        packed: true,
      },
    }),
  );
}

export const config: SubscriberConfig = { event: "order.fulfillment_created" };
