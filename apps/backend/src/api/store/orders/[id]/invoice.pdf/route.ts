import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { buildInvoices } from "../../../../../lib/invoice/data";
import { invoiceLocale, sendPdf } from "../../../../../lib/invoice/http";
import { renderInvoices } from "../../../../../lib/invoice/pdf";

/**
 * GET /store/orders/:id/invoice.pdf?locale=en|bn (#345, #789): the same invoice for the
 * signed-in customer's **own** order (anyone else gets 404, so order ids reveal nothing).
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  // On /store, Medusa's locale middleware moves `?locale=` to `req.locale`.
  const locale = invoiceLocale((req as { locale?: string }).locale);
  const invoices = await buildInvoices(
    req.scope,
    [req.params.id!],
    locale,
    req.auth_context.actor_id,
  );
  if (!invoices.length) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
  sendPdf(res, await renderInvoices(invoices, locale), `invoice-${invoices[0]!.number}.pdf`);
}
