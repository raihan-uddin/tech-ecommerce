import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { courierInfo } from "../../../lib/courier-api/booking";
import { COURIERS, trackingTemplates } from "../../../lib/couriers";

/**
 * GET /admin/couriers (`orders.view`, #624): the fixed courier list for the shipment form,
 * whether each has a tracking URL template (else staff paste the tracking URL themselves), and
 * `api`: true when the courier can be booked from the order page (its connector is switched on),
 * and only then `actions`: what else its API can do from here ("check", "cancel", "quote",
 * "areas"), `destination` when the courier needs the parcel's destination in its own names with
 * every booking, and `sandbox`: true while its bookings go to its test server. A courier that is
 * off answers exactly as before.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [templates, active] = await Promise.all([
    trackingTemplates(req.scope),
    courierInfo(req.scope),
  ]);
  res.json({
    couriers: COURIERS.map((c) => ({
      ...c,
      tracking_url_template: templates[c.code] ?? null,
      api: Object.hasOwn(active, c.code),
      ...active[c.code],
    })),
  });
}
