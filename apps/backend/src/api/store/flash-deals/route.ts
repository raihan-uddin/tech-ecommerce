import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { dealProducts, listFlashLists, pickLive } from "../../../lib/flash-deal";

/**
 * GET /store/flash-deals → `{flash_deal: {id, starts_at, ends_at, products: [{id, quantity,
 * claimed}]} | null}` (issue 1073): the flash deal that is live now, or null (lib/flash-deal.ts
 * has the rules). `id` is the price list's id: the storefront shows a product only while its
 * calculated price comes from that list, so the deal price is the price checkout charges.
 * `quantity` is the deal quantity staff entered and `claimed` the units ordered since the start,
 * both null when no quantity was entered. Storefront cache tag: `listing`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const list = pickLive(await listFlashLists(req.scope), new Date());
  if (!list) {
    res.json({ flash_deal: null });
    return;
  }
  res.json({
    flash_deal: {
      id: list.id,
      starts_at: new Date(list.starts_at!).toISOString(),
      ends_at: new Date(list.ends_at!).toISOString(),
      products: await dealProducts(req.scope, list),
    },
  });
}
