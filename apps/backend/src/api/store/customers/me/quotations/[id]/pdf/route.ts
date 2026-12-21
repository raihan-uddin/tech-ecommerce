import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { ownQuotation, sessionCustomer } from "../../../../../../../lib/builder/account";

/**
 * GET /store/customers/me/quotations/:id/pdf: the quotation's PDF, read from the private bucket
 * and streamed by the backend after the ownership check (another customer's id: 404). No storage
 * URL or key leaves the API, and the response is never cached.
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const q = await ownQuotation(req.scope, sessionCustomer(req), req.params.id!);
  if (!q.pdf_file_id) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "This quotation has no PDF.");
  }
  const bytes = await req.scope.resolve(Modules.FILE).getAsBuffer(q.pdf_file_id);
  // The number is Q-YYYY-NNNNN (Latin letters, digits and dashes only).
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${q.number}.pdf"`);
  res.setHeader("Content-Length", String(bytes.length));
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.status(200).end(bytes);
}
