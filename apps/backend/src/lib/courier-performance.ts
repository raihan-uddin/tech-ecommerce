import type { MedusaContainer } from "@medusajs/framework/types";
import { SHIPPING_MODULE } from "../modules/shipping";
import type ShippingModuleService from "../modules/shipping/service";
import { isCounted, type ShipmentRow } from "./shipments-list";

/** "Courier performance" is about the parcels packed in this many days, today included. */
export const PERFORMANCE_DAYS = 30;

/**
 * How one courier did with its parcels (issue 581), counted from the rows of the Shipments list.
 * `parcels` = `open` + `delivered` + `returned`; each parcel is in one of the three, by where it
 * stands now (`ShipmentRow.group`).
 */
export type CourierPerformance = {
  /** As in the list's courier filter; null = sent without a courier's name. */
  courier: string | null;
  parcels: number;
  /** Booked, on the way, on hold or after a failed attempt. */
  open: number;
  /** Of `open`: booked and not picked up yet. */
  booked: number;
  delivered: number;
  /** The list's "Returned or cancelled": coming back, came back, lost, or cancelled after the pickup. */
  returned: number;
  /** Of `returned`: those staff said are lost. */
  lost: number;
  /** Parcels with a failed delivery attempt on record, however often, and wherever they are now. */
  failed: number;
  /** A courier's API reports on these: an attempt before their newest status is not on record. */
  by_api: number;
  /** Mean days from sent to delivered, one decimal, and how many parcels it is the mean of. */
  days: number | null;
  timed: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * One line per courier, most parcels first, of the parcels that count (`isCounted`). Left out and
 * told apart: test bookings (`tests`), and real bookings cancelled before the pickup (`cancelled`).
 * `failedIds`: parcels staff entered a failed
 * attempt for.
 */
export function courierPerformance(
  rows: ShipmentRow[],
  failedIds: ReadonlySet<string>,
): { couriers: CourierPerformance[]; tests: number; cancelled: number } {
  const real = rows.filter(isCounted);
  const names = [...new Set(real.map((r) => r.courier))];
  const couriers = names.map((courier): CourierPerformance => {
    const all = real.filter((r) => r.courier === courier);
    const count = (is: (r: ShipmentRow) => boolean) => all.filter(is).length;
    const delivered = count((r) => r.group === "delivered");
    const returned = count((r) => r.group === "returning");
    // Some are marked as sent only after the delivery: they say nothing about the time it took.
    const took = all.flatMap((r) => {
      const ms =
        r.group === "delivered" && r.sent_at && r.delivered_at
          ? Date.parse(r.delivered_at) - Date.parse(r.sent_at)
          : 0;
      return ms > 0 ? [ms / DAY_MS] : [];
    });
    return {
      courier,
      parcels: all.length,
      open: all.length - delivered - returned,
      booked: count((r) => r.group === "booked"),
      delivered,
      returned,
      lost: count((r) => r.not_arrived === "lost"),
      failed: count((r) => r.group === "failed" || failedIds.has(r.id)),
      by_api: count((r) => r.by_api),
      days: took.length
        ? Math.round((took.reduce((sum, d) => sum + d, 0) / took.length) * 10) / 10
        : null,
      timed: took.length,
    };
  });
  return {
    couriers: couriers.sort(
      (a, b) => b.parcels - a.parcels || (a.courier ?? "").localeCompare(b.courier ?? ""),
    ),
    tests: rows.filter((r) => r.group !== "waiting" && r.sandbox).length,
    cancelled: rows.filter((r) => r.booking_cancelled && !r.sandbox).length,
  };
}

/** Which of these parcels staff entered a failed attempt for (withdrawn entries do not count). */
export async function failedAttemptsOf(
  container: MedusaContainer,
  fulfillmentIds: string[],
): Promise<Set<string>> {
  if (!fulfillmentIds.length) return new Set();
  const events = await container
    .resolve<ShippingModuleService>(SHIPPING_MODULE)
    .listShipmentEvents(
      { fulfillment_id: fulfillmentIds, status: "failed_attempt" },
      { select: ["id", "fulfillment_id"], take: null },
    );
  return new Set(events.map((e) => e.fulfillment_id));
}
