// No imports: the admin's order page uses it too.

/**
 * The shop's own people bring the parcel (issue 483): saved in the courier's place, as this code.
 * It has no tracking number. Who carries it may be in `fulfillment.metadata.carried_by` (a name):
 * for staff only, never in a store answer, an email or on the label.
 */
export const OWN_DELIVERY = "own_delivery";
export const OWN_DELIVERY_NAME = "Own delivery";
export const isOwnDelivery = (courier: unknown) =>
  typeof courier === "string" &&
  [OWN_DELIVERY, OWN_DELIVERY_NAME.toLowerCase()].includes(courier.trim().toLowerCase());

type ParcelBooking = {
  status?: string;
  raw_status?: string | null;
  status_at?: string;
  tracking_number?: string;
  sandbox?: unknown;
};

/**
 * The courier booking (`metadata.courier_booking`) a parcel really went out with. null for one
 * that was cancelled at the courier before the parcel left, by hand or with our own people: it
 * says nothing about this parcel (issue 1882). Cancelled after that, it still counts.
 */
export function parcelBooking(
  f:
    | {
        metadata?: Record<string, unknown> | null;
        shipped_at?: unknown;
        delivered_at?: unknown;
      }
    | null
    | undefined,
): ParcelBooking | null {
  const booking = f?.metadata?.courier_booking as ParcelBooking | null | undefined;
  if (!booking || isOwnDelivery(f?.metadata?.courier)) return null;
  // Staff can mark a parcel delivered that was never marked shipped.
  const left = f?.shipped_at ?? f?.delivered_at;
  const before =
    booking.status === "cancelled" &&
    !!left &&
    !!booking.status_at &&
    new Date(booking.status_at) < new Date(left as string);
  return before ? null : booking;
}
