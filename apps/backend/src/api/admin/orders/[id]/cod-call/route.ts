import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  appendCodCallWorkflow,
  COD_OUTCOMES,
} from "../../../../../workflows/orders/append-cod-call";

export const CodCallBody = z
  .object({
    outcome: z.enum(COD_OUTCOMES),
    note: z.string().trim().max(500).default(""),
  })
  .strict();

/**
 * POST /admin/orders/:id/cod-call {outcome, note} (`orders.edit`): appends a COD confirmation
 * call to `metadata.cod_call` with the staff member and time set on the server; audited.
 */
export async function POST(req: MedusaRequest<z.infer<typeof CodCallBody>>, res: MedusaResponse) {
  const orderId = req.params.id!;
  const { result } = await req.scope.resolve(Modules.LOCKING).execute(`cod-call:${orderId}`, () =>
    appendCodCallWorkflow(req.scope).run({
      input: { order_id: orderId, ...req.validatedBody, actor: auditActor(req) },
    }),
  );
  res.json({ order_id: result.order_id, cod_call: result.cod_call });
}
