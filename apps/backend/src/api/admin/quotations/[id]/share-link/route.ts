import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { adminQuotationViews } from "../../../../../lib/quotation-admin";
import { newQuotationLink } from "../../../../../lib/quotation-link";

/**
 * POST /admin/quotations/:id/share-link (`demand.edit`, issue 1786): a new link when the old one
 * was withdrawn or has ended; a link that still works is kept. A staff quotation: 400 not_allowed.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const row = await newQuotationLink(req.scope, req.params.id!, auditActor(req));
  const [view] = await adminQuotationViews(req, [row as never]);
  res.json({ quotation: view });
}
