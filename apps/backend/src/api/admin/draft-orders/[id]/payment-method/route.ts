import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { recordAuditWithRetry } from "../../../../../lib/audit/record";
import { PAYMENT_CHOICE, readDraft, refuse } from "../../../../../lib/draft-payment";
import { writeOrderMetadataKey } from "../../../../../lib/order-metadata";

export const DraftPaymentMethodBody = z.object({ payment_method: z.enum(["cod", "showroom"]) });

/**
 * POST /admin/draft-orders/:id/payment-method {payment_method} (`orders.create`, issue 1934): how the
 * customer pays, saved on the draft under the order's lock. 409 once it is an order.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof DraftPaymentMethodBody>>,
  res: MedusaResponse,
) {
  const id = req.params.id!;
  const { payment_method } = req.validatedBody;
  if (!(await readDraft(req.scope, id))) {
    return refuse(res, {
      code: "not_a_draft",
      message: "Nothing was saved: this is no longer a draft. / কিছু সেভ হয়নি: এটি আর খসড়া নেই।",
    });
  }
  const { before } = await writeOrderMetadataKey(
    req.scope,
    id,
    PAYMENT_CHOICE,
    () => payment_method,
  );
  await recordAuditWithRetry(req.scope, {
    actor: auditActor(req),
    action: "draft-orders.payment-method",
    entity_type: "draft-orders",
    entity_id: id,
    before: { payment_method: before ?? null },
    after: { payment_method },
  });
  res.json({ payment_method });
}
