import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { inShop } from "../../../../../lib/courier-api/booking";
import { orderParcels, refuseEvent } from "../../../../../lib/parcel-events";
import { currentEventsOf, parcelStatus } from "../../../../../lib/parcel-status";
import { SHIPPING_MODULE } from "../../../../../modules/shipping";
import {
  MAX_BRANCH,
  MAX_NOTE,
  STAFF_EVENT_STATUSES,
} from "../../../../../modules/shipping/models/shipment-event";
import type ShippingModuleService from "../../../../../modules/shipping/service";

/**
 * GET /admin/orders/:id/parcel-events (`orders.view`, issue 483): per parcel its current status,
 * the events staff entered (newest first, internal notes and who wrote them too, withdrawn ones
 * left out), and why no status or no note can be added now (`no_status`, `no_note`; null = it can).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const order = await orderParcels(req.scope, req.params.id!);
  const parcels = (order.fulfillments ?? []).filter((f) => !!f);
  const ids = parcels.map((f) => f.id);
  const [current, rows] = await Promise.all([
    currentEventsOf(req.scope, ids),
    req.scope
      .resolve<ShippingModuleService>(SHIPPING_MODULE)
      .listShipmentEvents(
        { fulfillment_id: ids },
        { order: { happened_at: "DESC", created_at: "DESC" }, take: null },
      ),
  ]);
  const staff = [...new Set(rows.flatMap((e) => e.created_by ?? []))];
  const users = staff.length
    ? await req.scope
        .resolve(Modules.USER)
        .listUsers({ id: staff }, { select: ["id", "first_name", "last_name"], take: null })
    : [];
  const names = new Map(
    users.map((u) => [u.id, [u.first_name, u.last_name].filter(Boolean).join(" ") || null]),
  );
  res.json({
    // For the form, so it offers what the server takes.
    statuses: STAFF_EVENT_STATUSES,
    max: { branch: MAX_BRANCH, note: MAX_NOTE },
    parcels: parcels.map((f) => ({
      id: f.id,
      canceled: !!f.canceled_at,
      sent: !!(f.shipped_at || f.delivered_at),
      current: parcelStatus(order, inShop(f), current),
      no_status: refuseEvent(order, f, { status: "at_hub", note_public: false }),
      no_note: refuseEvent(order, f, { status: null, note_public: false }),
      events: rows
        .filter((e) => e.fulfillment_id === f.id)
        .map((e) => ({
          id: e.id,
          status: e.status,
          branch: e.branch,
          note: e.note,
          note_public: e.note_public,
          happened_at: e.happened_at,
          created_at: e.created_at,
          by: names.get(e.created_by ?? "") ?? null,
        })),
    })),
  });
}
