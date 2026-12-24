import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { cancelOrderPayableWorkflow } from "../../../../../workflows/orders/cancel-order";

/**
 * POST /admin/orders/:id/cancel (`orders.edit`): replaces Medusa's route, same request and answer.
 * The only difference: a cancel that fails and is undone leaves the order payable (issue 1708).
 * Order lock, open-change check and audit are in middlewares.ts, as for Medusa's own.
 */
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const id = req.params.id!;
  await cancelOrderPayableWorkflow(req.scope).run({
    input: { order_id: id, canceled_by: req.auth_context.actor_id },
  });
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: req.queryConfig.fields,
    filters: { id },
  });
  res.json({ order: data[0] });
}
