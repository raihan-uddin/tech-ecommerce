import type { MedusaResponse, MedusaStoreRequest } from "@medusajs/framework/http";
import { listPublicCoupons } from "../../../../lib/public-coupons";
import { CURRENCY } from "../../../../lib/seed-store";

/**
 * GET /store/offers/coupons → `{coupons: [{code, type, value, selected_products, minimum,
 * ends_at}]}` (issue 243): the coupon codes a shopper can use now, for the offers hub. Medusa
 * promotions with a code, active, inside their campaign dates, budget not used up, no condition
 * but a minimum order, and published by staff (`show_on_offers: true` in metadata; lib/public-coupons.ts).
 * Nothing else about a promotion is exposed. Storefront cache tag: `listing` (and the 10-minute
 * safety net: a promotion change sends no revalidation).
 */
export async function GET(req: MedusaStoreRequest, res: MedusaResponse) {
  res.json({ coupons: await listPublicCoupons(req.scope, CURRENCY) });
}
