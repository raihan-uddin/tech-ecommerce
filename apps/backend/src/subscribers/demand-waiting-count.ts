import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { revalidateWaitingCount } from "../lib/waiting-count";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import { DEMAND_EVENTS } from "../workflows/demand/store-demand";

/** A new Notify me sign-up: the product page's waiting count follows (issue 817). */
export default async function demandWaitingCount({
  event: { data },
  container,
}: SubscriberArgs<{ id: string }>) {
  const [alert] = await container
    .resolve<DemandModuleService>(DEMAND_MODULE)
    .listStockAlerts({ id: data.id }, { select: ["product_id"], take: 1 });
  if (alert) await revalidateWaitingCount(container, [alert.product_id]);
}

export const config: SubscriberConfig = { event: DEMAND_EVENTS.alertCreated };
