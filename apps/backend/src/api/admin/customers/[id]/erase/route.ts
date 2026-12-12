import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { recordAudit } from "../../../../../lib/audit/record";
import { erasePersonalData } from "../../../../../lib/personal-data";

/** Typed by the Owner in the admin, so a stray click erases nothing. */
export const EraseCustomerBody = z.object({ confirm: z.literal("ERASE") }).strict();

/**
 * POST /admin/customers/:id/erase {confirm: "ERASE"} (Owner only, security review M2): removes
 * the customer's personal details from the customer, addresses, orders, deliveries, carts,
 * reviews, questions, alerts and requests, and their sign-in; keeps orders and amounts
 * (docs/runbooks/personal-data-requests.md). 400 while an order is still open.
 * 200 `{erased: {<what>: <rows>}}`. The audit entry (who, when; no personal data) is written
 * after the checks and before anything changes: if it cannot be written, nothing is erased.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof EraseCustomerBody>>,
  res: MedusaResponse,
) {
  const id = req.params.id!;
  const erased = await erasePersonalData(req.scope, id, () =>
    recordAudit(req.scope, {
      actor: auditActor(req),
      action: "customer.erase",
      entity_type: "customer",
      entity_id: id,
    }),
  );
  res.json({ erased });
}
