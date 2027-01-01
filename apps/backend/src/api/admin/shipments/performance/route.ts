import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  courierPerformance,
  failedAttemptsOf,
  PERFORMANCE_DAYS,
} from "../../../../lib/courier-performance";
import { lastDays } from "../../../../lib/order-queue";
import { can, staffAccess } from "../../../../lib/rbac/guard";
import { loadShipments } from "../../../../lib/shipments-list";

/**
 * GET /admin/shipments/performance (`orders.view`, issue 581): how each courier did with the
 * parcels packed in the last PERFORMANCE_DAYS days (Dhaka), from the rows GET /admin/shipments
 * lists for the same days with `counted=1` → { couriers: CourierPerformance[], tests (test
 * bookings) and cancelled (bookings cancelled before the pickup), both not counted, capped, from, to, own_location }. Counts and days only: no customer, no amount.
 *
 * Staff limited to a location get the figures of their own location's parcels, as in the list.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const access = staffAccess(req);
  const location = can(access, "staff.manage") ? null : access.location_id;
  const range = lastDays(PERFORMANCE_DAYS);
  const { rows, capped } = await loadShipments(req.scope, range, location);
  const failed = await failedAttemptsOf(
    req.scope,
    rows.map((r) => r.id),
  );
  res.json({ ...courierPerformance(rows, failed), capped, ...range, own_location: !!location });
}
