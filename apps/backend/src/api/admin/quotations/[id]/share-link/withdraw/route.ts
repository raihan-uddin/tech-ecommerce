import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../../lib/audit/actor";
import { adminQuotationViews } from "../../../../../../lib/quotation-admin";
import { withdrawQuotationLink } from "../../../../../../lib/quotation-link";

/**
 * POST /admin/quotations/:id/share-link/withdraw (`demand.edit`, issue 1786): `/b/{code}` and the
 * QR code on a PDF already sent stop working for good. No link: 400 not_allowed.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const row = await withdrawQuotationLink(req.scope, req.params.id!, auditActor(req));
  const [view] = await adminQuotationViews(req, [row as never]);
  res.json({ quotation: view });
}
