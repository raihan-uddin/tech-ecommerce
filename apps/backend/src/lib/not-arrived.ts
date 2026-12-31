// A parcel that did not arrive (issue 1965): what the server (lib/parcel-not-arrived.ts) and the
// admin both need to know about it.

export type NotArrived =
  | { result: "came_back"; sellable: true; note?: string | undefined }
  | { result: "came_back"; sellable: false; note: string }
  | { result: "lost"; note: string };

/** `fulfillment.metadata.not_arrived`: how staff see the parcel. Who, when and why: activity log. */
export type NotArrivedMark = { result: NotArrived["result"]; at: string };

export function notArrivedOf(f: {
  metadata?: Record<string, unknown> | null;
}): NotArrivedMark | null {
  const m = f.metadata?.not_arrived as NotArrivedMark | null | undefined;
  return m?.result === "came_back" || m?.result === "lost" ? m : null;
}

// Shown in Bangla too: admin/lib/sdk.ts has the same sentences as keys.
export const NOT_ON_ITS_WAY =
  "This parcel is not on its way any more. Open the order again to see its status.";
export const STILL_BOOKED =
  "The courier still has a booking for this parcel. Cancel it in the courier portal first, then try again.";
export const OTHER_BEING_BOOKED =
  "A parcel of this order is being booked with a courier right now. Wait two minutes, then try again.";
export const LOCATION_GONE =
  "The stock location where this parcel was packed was deleted. Choose the location the order will be packed from now.";
export const LOCATION_UNKNOWN = "This stock location does not exist any more. Choose another one.";
export const RETURN_OPEN =
  "Products of this parcel are on a return. Cancel that return first, then try again.";
export const ORDER_CHANGED =
  "The order was changed after this parcel left, so this cannot be recorded here. Ask the Owner.";
