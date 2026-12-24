import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { auditActor } from "../../../lib/audit/actor";
import { recordAudit } from "../../../lib/audit/record";
import { invoiceLocale, sendPdf } from "../../../lib/invoice/http";
import { buildLabels } from "../../../lib/parcel-label/data";
import { LABEL_SIZES, renderLabels, type LabelSize } from "../../../lib/parcel-label/pdf";
import { outsideOwnLocation, staffAccess } from "../../../lib/rbac/guard";

/** Most orders in one print: a day's batch, and a bound on the work one request can ask for. */
export const MAX_LABEL_ORDERS = 50;

/**
 * GET /admin/parcel-labels?order_ids=a,b,c&size=100x150|a4&locale=en|bn (`orders.view`, issue
 * 495): one PDF with a label for every packed parcel of the orders, in the order asked.
 *
 * A label shows what the order page shows (name, phone, address), so the key is the same as the
 * invoice's. Staff limited to a location print the parcels packed at their own location only.
 * Every print is written to the audit log: the ids of the orders found and of their parcels; no
 * name, phone or address.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);
  const ids = [
    ...new Set(
      String(req.query.order_ids ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  if (!ids.length || ids.length > MAX_LABEL_ORDERS) {
    throw invalid(`Choose 1 to ${MAX_LABEL_ORDERS} orders to print labels for.`);
  }
  const size = (req.query.size ?? LABEL_SIZES[0]) as LabelSize;
  if (!LABEL_SIZES.includes(size)) throw invalid(`size is one of: ${LABEL_SIZES.join(", ")}`);
  const locale = invoiceLocale(req.query.locale);
  const access = staffAccess(req);

  const { labels, found, unpacked, elsewhere } = await buildLabels(
    req.scope,
    ids,
    locale,
    // A parcel with no location is nobody's own: location-limited staff do not print it.
    (locationId) => !outsideOwnLocation(access, locationId ?? ""),
  );
  if (!found.length) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Orders not found");
  if (elsewhere.length) {
    throw new MedusaError(
      MedusaError.Types.FORBIDDEN,
      `Your role prints labels for parcels packed at your own location only (orders ${elsewhere.join(", ")}).`,
    );
  }
  if (unpacked.length) {
    throw invalid(
      `No packed parcel yet for orders ${unpacked.join(", ")}. Mark them packed first.`,
    );
  }
  const pdf = await renderLabels(labels, size, locale);
  await recordAudit(req.scope, {
    actor: auditActor(req),
    action: "parcel_label.print",
    entity_type: "order",
    entity_id: found.length === 1 ? found[0] : null,
    after: { order_ids: found, fulfillment_ids: labels.map((l) => l.fulfillment_id), size },
  });
  sendPdf(res, pdf, "parcel-labels.pdf");
}
