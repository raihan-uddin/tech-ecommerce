import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { doNotCharge, NOT_CHARGED } from "../../../../../lib/replacement-return";

export const NotChargedBody = z
  .object({ reason: z.enum(NOT_CHARGED), amount: z.number().int().positive() })
  .strict();

/**
 * POST /admin/returns/:id/not-charged {reason, amount} (`refunds.create`, issue 2003): the customer
 * does not pay for the old product of a return closed with /not-coming. Once; never a refund.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof NotChargedBody>>,
  res: MedusaResponse,
) {
  const refusal = await doNotCharge(
    req.scope,
    req.params.id!,
    req.validatedBody,
    auditActor(req),
    res.locals.lockedOrderId as string | undefined,
  );
  if (refusal) return res.status(409).json({ type: "not_allowed", ...refusal });
  res.json({ taken_off: req.validatedBody.amount });
}
