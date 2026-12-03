import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { buildInvoices } from "../../../../../lib/invoice/data";
import { invoiceLocale, sendPdf } from "../../../../../lib/invoice/http";
import { renderInvoices } from "../../../../../lib/invoice/pdf";

/**
 * GET /admin/orders/:id/invoice.pdf?locale=en|bn (`orders.view`, #345): the order's invoice with
 * the business and legal details from settings.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const locale = invoiceLocale(req.query.locale);
  const invoices = await buildInvoices(req.scope, [req.params.id!], locale);
  if (!invoices.length) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Order not found");
  sendPdf(res, await renderInvoices(invoices, locale), `invoice-${invoices[0]!.number}.pdf`);
}
