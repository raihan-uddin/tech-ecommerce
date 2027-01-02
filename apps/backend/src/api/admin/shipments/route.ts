import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { dhakaDay, limitRange } from "../../../lib/order-queue";
import { can, LIST_DEPTH_CAP, staffAccess } from "../../../lib/rbac/guard";
import {
  codToCollect,
  groupCounts,
  isCounted,
  loadShipments,
  matchesCourier,
  SHIPMENT_TABS,
} from "../../../lib/shipments-list";

const day = z.string().refine((d) => !!dhakaDay(d), "date like 2026-12-10");

const ShipmentsQuery = z.object({
  status: z.enum(SHIPMENT_TABS).default("all"),
  courier: z.string().trim().min(1).max(100).optional(),
  counted: z.literal("1").optional(),
  from: day.optional(),
  to: day.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /admin/shipments (`orders.view`, #492): the parcels to deliver, last packed first.
 * Query: status (all | waiting | booked | on_the_way | on_hold | failed | returning | delivered),
 * courier (a courier code or name, or `none` = no courier yet), counted (`1` =
 * only the parcels that GET /admin/shipments/performance counts), from, to (the days the parcel was
 * packed, YYYY-MM-DD, Dhaka), limit, offset.
 * → { shipments, count, counts (per status, for the other filters), cod (`total` taka the couriers
 *     still collect, `unsure` and `tests` parcels not in it, `own` the same for own delivery),
 *     couriers (of the date range, with "Own delivery"), capped, from, to, own_location (true =
 *     only parcels packed at the staff member's own location) }.
 *
 * As on the order queue, a role without `customers.export` reads LIST_DEPTH_CAP rows and 31 days
 * at a time. Without `customers.view` a row has no phone number; no row has an email address.
 * Staff limited to a location see its parcels only, the ones they may book and print labels for.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = ShipmentsQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  let query = parsed.data;
  const access = staffAccess(req);
  if (!can(access, "customers.export")) {
    if (query.offset + query.limit > LIST_DEPTH_CAP) {
      throw new MedusaError(
        MedusaError.Types.FORBIDDEN,
        `Your role sees the first ${LIST_DEPTH_CAP} rows of this list only. Use the filters.`,
      );
    }
    query = { ...query, ...limitRange(query) };
  }
  const location = can(access, "staff.manage") ? null : access.location_id;
  const { rows: all, capped } = await loadShipments(req.scope, query, location);
  const filtered = all.filter(
    (r) => matchesCourier(r, query.courier) && (!query.counted || isCounted(r)),
  );
  const rows = query.status === "all" ? filtered : filtered.filter((r) => r.group === query.status);
  const contacts = can(access, "customers.view");
  res.json({
    shipments: rows
      .slice(query.offset, query.offset + query.limit)
      .map(({ phone, ...row }) => (contacts ? { ...row, phone } : row)),
    count: rows.length,
    offset: query.offset,
    limit: query.limit,
    counts: groupCounts(filtered),
    cod: codToCollect(filtered),
    couriers: [...new Set(all.map((r) => r.courier).filter((c): c is string => !!c))].sort(),
    capped,
    from: query.from,
    to: query.to,
    own_location: !!location,
  });
}
