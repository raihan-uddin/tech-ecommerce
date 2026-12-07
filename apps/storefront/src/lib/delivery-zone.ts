// Product page delivery card (issue 906, T-03 198:3769): the shopper picks Inside or Outside
// Dhaka and the card shows that zone's fee. Fees come only from `GET /store/settings/storefront`
// (`delivery`), which the backend reads from the real shipping options; nothing here is a fee.
// The choice is a functional preference kept in localStorage (no consent needed, never sent to
// the server, so cached pages stay the same for everyone).

export type DeliveryZone = "inside" | "outside";

/** Where the shopper's zone is kept. */
export const DELIVERY_ZONE_KEY = "tn_delivery_zone";
export const DEFAULT_ZONE: DeliveryZone = "inside";
export const ZONES: readonly DeliveryZone[] = ["inside", "outside"];

/** `delivery` of the storefront settings, as the Store API sends it. */
export interface DeliverySettings {
  inside_dhaka?: number;
  outside_dhaka?: number;
  pickup?: number;
  free_over?: number | null;
}

/** Fees in taka the card can show; a missing or invalid value is left out, never guessed. */
export interface DeliveryFees {
  inside?: number;
  outside?: number;
  pickup?: number;
  /** Home delivery is free from this cart total; null = the shop has no free delivery. */
  freeOver: number | null;
}

const fee = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : undefined);

export function deliveryFees(d: DeliverySettings | undefined): DeliveryFees {
  const out: DeliveryFees = { freeOver: null };
  const inside = fee(d?.inside_dhaka);
  const outside = fee(d?.outside_dhaka);
  const pickup = fee(d?.pickup);
  if (inside !== undefined) out.inside = inside;
  if (outside !== undefined) out.outside = outside;
  if (pickup !== undefined) out.pickup = pickup;
  const free = d?.free_over;
  // 0 or less would mean "always free", which checkout does not do through this setting.
  if (typeof free === "number" && Number.isFinite(free) && free > 0) out.freeOver = free;
  return out;
}

/** A stored value back to a zone; anything unknown is the default. */
export function parseZone(raw: string | null | undefined): DeliveryZone {
  return raw === "outside" ? "outside" : DEFAULT_ZONE;
}

export function zoneFee(fees: DeliveryFees, zone: DeliveryZone): number | undefined {
  return zone === "inside" ? fees.inside : fees.outside;
}

/** The zone picker is a real control only when both zones have a fee to switch between. */
export function canPickZone(fees: DeliveryFees): boolean {
  return fees.inside !== undefined && fees.outside !== undefined;
}
