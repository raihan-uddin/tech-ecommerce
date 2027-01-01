import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { shopChannelId } from "../../../lib/shop-channel";

/**
 * GET /admin/shop-channel (`catalogue.edit`, issue 2318) → { sales_channel_id }: the sales channel
 * the shop sells through (lib/shop-channel), or null without one. The new admin puts a product it
 * creates there; the browser never picks a channel itself.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ sales_channel_id: await shopChannelId(req.scope) });
}
