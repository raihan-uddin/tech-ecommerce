import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { closeReplacementReturn, NOT_COMING } from "../../../../../lib/replacement-return";
import { STAFF_NOTE_MAX } from "../../../../../workflows/orders/append-staff-note";

export const NotComingBody = z
  .object({
    reason: z.enum(NOT_COMING),
    owed: z.number().int().nonnegative(),
    note: z.string().max(STAFF_NOTE_MAX).optional(),
  })
  .strict();

/**
 * POST /admin/returns/:id/not-coming {reason, owed, note?} (`refunds.create`, issue 2003): the old
 * product of an exchange or claim never comes back. Moves no money and no stock. 409 with nothing
 * changed while the new product is not sent, or when the page is out of date.
 */
export async function POST(req: MedusaRequest<z.infer<typeof NotComingBody>>, res: MedusaResponse) {
  const refusal = await closeReplacementReturn(
    req.scope,
    req.params.id!,
    req.validatedBody,
    auditActor(req),
    res.locals.lockedOrderId as string | undefined,
  );
  if (refusal) return res.status(409).json({ type: "not_allowed", ...refusal });
  res.json({ closed: true });
}
