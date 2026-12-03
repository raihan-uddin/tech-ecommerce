import type { Lang } from "./i18n";

// Invoice PDFs (#345). Both are GET routes behind the staff session, so the browser opens them
// in a new tab, where staff print or save the file.

/** Most orders in one print, as the server allows (src/api/admin/invoices/route.ts). */
export const MAX_INVOICES = 50;

export function invoiceUrl(orderId: string, lang: Lang): string {
  return `/admin/orders/${encodeURIComponent(orderId)}/invoice.pdf?locale=${lang}`;
}

/** One PDF with an invoice per order, or null when there are none or too many to print at once. */
export function invoicesUrl(orderIds: string[], lang: Lang): string | null {
  if (!orderIds.length || orderIds.length > MAX_INVOICES) return null;
  return `/admin/invoices?locale=${lang}&order_ids=${orderIds.map(encodeURIComponent).join(",")}`;
}
