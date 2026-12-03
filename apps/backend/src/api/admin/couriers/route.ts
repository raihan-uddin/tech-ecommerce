import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { COURIERS, trackingTemplates } from "../../../lib/couriers";

/**
 * GET /admin/couriers (`orders.view`, #624): the fixed courier list for the shipment form, and
 * whether each has a tracking URL template (else staff paste the tracking URL themselves).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const templates = await trackingTemplates(req.scope);
  res.json({
    couriers: COURIERS.map((c) => ({ ...c, tracking_url_template: templates[c.code] ?? null })),
  });
}
