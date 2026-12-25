import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { courierLookup } from "../../../../../lib/courier-api/lookups";
import { CourierError } from "../../../../../lib/courier-api/provider";

/**
 * GET /admin/couriers/:code/quote?… (`orders.fulfil`): what the courier charges for a parcel,
 * asked from the courier's API with the courier's own query names (docs/runbooks/couriers-go-live.md).
 * 400 when the courier is off or has no such lookup, 422 with the courier's reason when it fails.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    res.json({ quote: await courierLookup(req.scope, req.params.code!, "quote", req.query) });
  } catch (err) {
    if (!(err instanceof CourierError)) throw err;
    res.status(422).json({ type: "courier_error", message: err.message });
  }
}
