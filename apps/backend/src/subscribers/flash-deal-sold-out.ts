import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { isLive, listFlashLists, listProductIds } from "../lib/flash-deal";
import { syncFlashDealSoldOutWorkflow } from "../workflows/pricing/sync-flash-deal-sold-out";

/**
 * The deal quantity is a cap (issue 1073): after an order is placed, a product of the live flash
 * deal whose ordered units reached its quantity loses the deal price; after an order is
 * cancelled, a product that is under its quantity again gets it back. A system action, audited
 * by the workflow. Runs after the order is committed, so a failure never affects the order.
 * Every live flash list that holds an ordered product is checked, not only the one the storefront
 * shows: one-product sales from the product screen (issue 2390) make several live deals normal,
 * and each one's cart price must stop at its own quantity.
 */
async function check(container: MedusaContainer, orderId: string) {
  const now = new Date();
  const live = (await listFlashLists(container)).filter((l) => isLive(l, now));
  if (!live.length) return;
  const { data: orders } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["id", "items.product_id"],
    filters: { id: orderId },
  });
  const items = (orders[0] as { items?: ({ product_id?: string | null } | null)[] } | undefined)
    ?.items;
  const products = [
    ...new Set((items ?? []).flatMap((i) => (i?.product_id ? [i.product_id] : []))),
  ];
  if (!products.length) return;
  for (const list of live) {
    const inList = new Set(await listProductIds(container, list));
    const ordered = products.filter((id) => inList.has(id));
    if (!ordered.length) continue;
    await syncFlashDealSoldOutWorkflow(container).run({
      input: { price_list_id: list.id, product_ids: ordered, actor: { user_id: null, role: null } },
    });
  }
}

export default async function flashDealSoldOut({
  event: { data, name },
  container,
}: SubscriberArgs<{ id: string }>) {
  try {
    await check(container, data.id);
  } catch (first) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(
        `[flash-deal] sold-out check after ${name} failed, trying again: ${(first as Error).message}`,
      );
    // The check is idempotent. A second failure goes to the event bus (it retries where it can);
    // the next order or widget save runs the same check for the whole list either way.
    await check(container, data.id);
  }
}

export const config: SubscriberConfig = { event: ["order.placed", "order.canceled"] };
