import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { buildInvoices } from "../../../lib/invoice/data";
import { invoiceLocale, sendPdf } from "../../../lib/invoice/http";
import { renderInvoices } from "../../../lib/invoice/pdf";

/** Most invoices in one file: a day's batch, and a bound on the work one request can ask for. */
export const MAX_INVOICES = 50;

/**
 * GET /admin/invoices?order_ids=a,b,c&locale=en|bn (`orders.view`, #345): one PDF with an invoice
 * per order, each on its own page, in the order asked. A read, so it sits beside the single
 * invoice as a GET; it is not under /admin/orders because core validates that path's requests.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const ids = [
    ...new Set(
      String(req.query.order_ids ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  if (!ids.length || ids.length > MAX_INVOICES) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Choose 1 to ${MAX_INVOICES} orders to print.`,
    );
  }
  const locale = invoiceLocale(req.query.locale);
  const invoices = await buildInvoices(req.scope, ids, locale);
  if (!invoices.length) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Orders not found");
  sendPdf(res, await renderInvoices(invoices, locale), "invoices.pdf");
}
