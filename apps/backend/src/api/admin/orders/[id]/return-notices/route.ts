import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { orderReturnList } from "../../../../../lib/order-return";

/**
 * GET /admin/orders/:id/return-notices (`orders.view`, issue 1835): the order's returns as the
 * customer reads about them, newest first, also those staff declined (core's own list leaves them
 * out). `shown` false = the customer sees a newer return instead.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [order] = await req.scope
    .resolve(Modules.ORDER)
    .listOrders({ id: req.params.id! }, { select: ["id", "customer_id"], take: 1 });
  if (!order) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
  res.json({
    returns: await orderReturnList(req.scope, {
      id: order.id,
      customer_id: order.customer_id ?? null,
    }),
  });
}
