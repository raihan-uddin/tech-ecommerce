import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { refreshStockStates } from "../lib/stock-refresh";

/**
 * A stock location was linked to or unlinked from a sales channel, or deleted (issue 1761), or a
 * publishable key got or lost a sales channel (issue 1775, lib/shop-channel.ts): what the shop
 * can sell changed for every product stocked there, so the search index and the pages
 * are refreshed. Medusa's own workflows send no event for this; these come from the link itself,
 * which every way of making the change goes through. A link created with the location already
 * empty costs one needless refresh: this is a rare staff action.
 */
export default async function stockLocationLinks({ container }: SubscriberArgs) {
  await refreshStockStates(container);
}

export const config: SubscriberConfig = {
  event: ["LinkSalesChannelStockLocation", "LinkPublishableApiKeySalesChannel"].flatMap((link) => [
    `${link}.attached`,
    `${link}.detached`,
  ]),
};
