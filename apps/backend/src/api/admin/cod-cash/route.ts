import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { codCash, receiveCodCash } from "../../../lib/cod-cash";
import type { ReceiveCodCashBody } from "./validators";

/**
 * GET /admin/cod-cash (`payments.mark_paid`, issue 499): orders with a delivered parcel whose Cash
 * on Delivery money is not recorded, oldest delivery first, and those whose customer paid nothing, as
 * staff said (issue 1845) → { orders: CodCashRow[], paid_nothing: PaidNothingRow[] }. No customer
 * details: the order number and the parcel's number are enough here.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json(await codCash(req.scope));
}

/**
 * POST /admin/cod-cash {orders: [{order_id, amount}]} (`payments.mark_paid`): records the cash of
 * each order on its own → { results: CodCashResult[] }, one per order in the order sent. 200 also
 * when some orders could not be recorded.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ReceiveCodCashBody>>,
  res: MedusaResponse,
) {
  res.json({
    results: await receiveCodCash(req.scope, req.validatedBody.orders, auditActor(req)),
  });
}
