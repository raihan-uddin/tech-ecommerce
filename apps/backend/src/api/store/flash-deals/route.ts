import type { MedusaResponse, MedusaStoreRequest } from "@medusajs/framework/http";
import { dealProducts, listFlashLists, pickLive, visibleProductIds } from "../../../lib/flash-deal";

/**
 * GET /store/flash-deals → `{flash_deal: {id, starts_at, ends_at, products: [{id, quantity,
 * claimed, sold_out}]} | null}` (issue 1073): the flash deal that is live now, or null (lib/flash-deal.ts
 * has the rules). `id` is the price list's id: the storefront shows a product only while its
 * calculated price comes from that list, so the deal price is the price checkout charges.
 * `quantity` is the deal quantity staff entered and `claimed` the units ordered since the start,
 * both null when no quantity was entered (counts are reused for 30 s). Only products that are
 * published and in the publishable key's sales channel are named. Storefront cache tag: `listing`.
 */
export async function GET(req: MedusaStoreRequest, res: MedusaResponse) {
  const list = pickLive(await listFlashLists(req.scope), new Date());
  if (!list) {
    res.json({ flash_deal: null });
    return;
  }
  const products = await dealProducts(req.scope, list);
  const channels = req.publishable_key_context?.sales_channel_ids ?? [];
  const visible = await visibleProductIds(
    req.scope,
    products.map((p) => p.id),
    channels,
  );
  res.json({
    flash_deal: {
      id: list.id,
      starts_at: new Date(list.starts_at!).toISOString(),
      ends_at: new Date(list.ends_at!).toISOString(),
      products: products
        .filter((p) => visible.has(p.id))
        // A sold-out product has all its units claimed, whatever a later cancellation did.
        .map((p) => ({
          id: p.id,
          quantity: p.quantity,
          claimed: p.sold_out && p.quantity !== null ? p.quantity : p.claimed,
          sold_out: p.sold_out,
        })),
    },
  });
}
