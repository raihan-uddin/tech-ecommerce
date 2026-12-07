import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { listFlashLists, pickLive } from "../lib/flash-deal";
import { syncFlashDealSoldOutWorkflow } from "../workflows/pricing/sync-flash-deal-sold-out";

/**
 * The deal quantity is a cap (issue 1073): after an order is placed, a product of the live flash
 * deal whose ordered units reached its quantity loses the deal price; after an order is
 * cancelled, a product that is under its quantity again gets it back. A system action, audited
 * by the workflow. Failures are logged, never thrown: the order itself is not affected.
 */
export default async function flashDealSoldOut({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const live = pickLive(await listFlashLists(container), new Date());
    if (!live) return;
    const { data: orders } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: ["id", "items.product_id"],
      filters: { id: data.id },
    });
    const items = (orders[0] as { items?: ({ product_id?: string | null } | null)[] } | undefined)
      ?.items;
    const products = [
      ...new Set((items ?? []).flatMap((i) => (i?.product_id ? [i.product_id] : []))),
    ];
    if (!products.length) return;
    await syncFlashDealSoldOutWorkflow(container).run({
      input: {
        price_list_id: live.id,
        product_ids: products,
        actor: { user_id: null, role: null },
      },
    });
  } catch (err) {
    logger.error(`[flash-deal] sold-out check after ${name} failed: ${(err as Error).message}`);
  }
}

export const config: SubscriberConfig = { event: ["order.placed", "order.canceled"] };
