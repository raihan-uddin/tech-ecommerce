import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { adminQuotationViews } from "../../../../../lib/quotation-admin";
import { cancelQuotation } from "../../../../../lib/quotation-staff";

/**
 * POST /admin/quotations/:id/cancel (`demand.edit`, #607): a quotation that is still quoted
 * (expired ones too) can no longer be accepted. Accepted or already cancelled: 400 not_allowed.
 * Audited `quotation.cancel`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const row = await cancelQuotation(req.scope, req.params.id!, auditActor(req));
  const [view] = await adminQuotationViews(req, [row as never]);
  res.json({ quotation: view });
}
