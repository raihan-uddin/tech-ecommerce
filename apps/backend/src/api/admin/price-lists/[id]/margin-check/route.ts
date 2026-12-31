import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { checkPriceList } from "../../../../../lib/margin-check";

/**
 * GET /admin/price-lists/:id/margin-check (`prices.view` and `cost.view`; issue 352): the products
 * this price list sells below cost plus the minimum margin → `{margin_check}`. A warning only.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  const [list] = await req.scope.resolve(Modules.PRICING).listPriceLists({ id: [id] }, { take: 1 });
  if (!list) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Price list not found");
  res.json({ margin_check: await checkPriceList(req.scope, id) });
}
