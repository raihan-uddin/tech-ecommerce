import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { loadClient } from "../../../../lib/client";

/**
 * GET /admin/shop-by-need/defaults (`content.view`, issue 1271): the Shop by need tiles built
 * into this shop (client.json `home.shopByNeed`), which the home page shows while the
 * `shop_by_need` setting holds no `tiles`. The admin starts editing from these. → {tiles}
 */
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  const home = ((await loadClient()) as unknown as { home?: { shopByNeed?: unknown[] } }).home;
  res.json({ tiles: home?.shopByNeed ?? [] });
}
