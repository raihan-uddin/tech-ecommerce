import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { auditActor } from "../../../../../lib/audit/actor";
import { recordAudit } from "../../../../../lib/audit/record";
import { accountService } from "../../../../../lib/builder/account";

/**
 * GET /admin/quotations/:id/pdf (`demand.view`, #607): the quotation's PDF from the private
 * bucket, streamed by the backend (no storage URL or key leaves the API, never cached). Audited
 * `quotation.pdf_download` before the file is sent: if the entry cannot be written, nothing is.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const q = await accountService(req.scope).retrieveQuotation(req.params.id!);
  if (!q.pdf_file_id) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "This quotation has no PDF.");
  }
  const bytes = await req.scope.resolve(Modules.FILE).getAsBuffer(q.pdf_file_id);
  await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "quotation.pdf_download",
    entity_type: "quotation",
    entity_id: q.id,
  });
  // The number is Q-YYYY-NNNNN (Latin letters, digits and dashes only).
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${q.number}.pdf"`);
  res.setHeader("Content-Length", String(bytes.length));
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.status(200).end(bytes);
}
