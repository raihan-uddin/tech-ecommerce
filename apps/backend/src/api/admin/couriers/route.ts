import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { activeCouriers } from "../../../lib/courier-api/booking";
import { COURIERS, trackingTemplates } from "../../../lib/couriers";

/**
 * GET /admin/couriers (`orders.view`, #624): the fixed courier list for the shipment form,
 * whether each has a tracking URL template (else staff paste the tracking URL themselves), and
 * `api`: true when the courier can be booked from the order page (its connector is switched on).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [templates, active] = await Promise.all([
    trackingTemplates(req.scope),
    activeCouriers(req.scope),
  ]);
  res.json({
    couriers: COURIERS.map((c) => ({
      ...c,
      tracking_url_template: templates[c.code] ?? null,
      api: active.includes(c.code),
    })),
  });
}
