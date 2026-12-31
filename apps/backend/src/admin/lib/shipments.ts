import type { Text } from "./i18n";
import type { NotArrivedMark } from "../../lib/not-arrived";
import { formatTaka } from "./money";
import { NOT_ARRIVED } from "./not-arrived";
import { COURIER_STATUS, type Courier } from "./orders";

// Shipments screen (#492): the row and filter shapes of GET /admin/shipments, its labels, and what
// each courier's price and area lookups ask for. Filtering and counting is done by the server.

export type ShipmentGroup =
  "waiting" | "booked" | "on_the_way" | "on_hold" | "failed" | "returning" | "delivered";
export type ShipmentTab = "all" | ShipmentGroup;

export type Shipment = {
  id: string;
  order_id: string;
  display_id: number;
  parcel: { n: number; count: number };
  packed_at: string;
  updated_at: string;
  customer: string | null;
  /** Only sent to a role with `customers.view`. */
  phone?: string | null;
  area: string | null;
  courier: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  group: ShipmentGroup;
  status: string | null;
  raw_status: string | null;
  /** Staff said that it came back or is lost (issue 1965). */
  not_arrived: NotArrivedMark["result"] | null;
  by_hand: boolean;
  own_delivery: boolean;
  /** Who brings an own delivery, when staff wrote it down. For staff only. */
  carried_by: string | null;
  sandbox: boolean;
  booking_unclear: boolean;
  bookable: boolean;
  /** Whole taka; null = not certain. */
  cod_amount: number | null;
};

/** Whole taka, and the parcels whose amount is not certain (not in it). */
type Cash = { total: number; unsure: number };
export type ShipmentsResponse = {
  shipments: Shipment[];
  count: number;
  counts: Record<ShipmentTab, number>;
  cod: Cash & { tests: number; own: Cash };
  couriers: string[];
  capped: boolean;
  from?: string;
  to?: string;
  own_location: boolean;
};

export type ShipmentFilters = { status: ShipmentTab; courier: string; from: string; to: string };
export const NO_SHIPMENT_FILTERS: ShipmentFilters = {
  status: "all",
  courier: "",
  from: "",
  to: "",
};

type Color = "grey" | "green" | "orange" | "red" | "blue" | "purple";
export const SHIPMENT_GROUP: Record<ShipmentGroup, { label: Text; color: Color }> = {
  waiting: { label: { en: "Waiting for a courier", bn: "কুরিয়ার বুকিং বাকি" }, color: "orange" },
  booked: { label: { en: "Booked", bn: "বুক হয়েছে" }, color: "purple" },
  on_the_way: { label: { en: "On the way", bn: "পথে আছে" }, color: "blue" },
  on_hold: { label: { en: "On hold", bn: "কুরিয়ারে আটকে আছে" }, color: "orange" },
  failed: { label: { en: "Failed attempt", bn: "ডেলিভারির চেষ্টা ব্যর্থ" }, color: "red" },
  returning: { label: { en: "Returned or cancelled", bn: "ফেরত বা বাতিল" }, color: "grey" },
  delivered: { label: { en: "Delivered", bn: "ডেলিভারি হয়েছে" }, color: "green" },
};
export const SHIPMENT_TABS: { tab: ShipmentTab; label: Text }[] = [
  { tab: "all", label: { en: "All", bn: "সব" } },
  ...(Object.keys(SHIPMENT_GROUP) as ShipmentGroup[]).map((tab) => ({
    tab,
    label: SHIPMENT_GROUP[tab].label,
  })),
];

/** What the status badge says: the exact step where we know it, else the group. */
export function statusText(
  s: Pick<Shipment, "group" | "status" | "own_delivery"> & Partial<Pick<Shipment, "not_arrived">>,
): Text {
  if (s.not_arrived) return NOT_ARRIVED[s.not_arrived];
  // A courier's "failed attempt" status also covers a hold; the group tells the two apart. "Handed
  // to courier" is not true for a parcel our own people bring.
  const vague = s.own_delivery ? "handed_to_courier" : "failed_attempt";
  const exact = s.status && s.status !== vague ? COURIER_STATUS[s.status] : undefined;
  return exact ?? SHIPMENT_GROUP[s.group].label;
}

/** The cash a parcel's courier collects, as its label says it. */
export function codText(s: Pick<Shipment, "cod_amount" | "sandbox">): Text {
  if (s.sandbox) return { en: "Test, no cash", bn: "টেস্ট, ক্যাশ নেই" };
  if (s.cod_amount === null) return { en: "Check with the office", bn: "অফিসে জেনে নিন" };
  if (s.cod_amount === 0) return { en: "No cash", bn: "ক্যাশ নেই" };
  const amount = formatTaka(s.cod_amount);
  return { en: amount, bn: amount };
}

/** "#1042", and "#1042 (2/3)" when the order has more parcels. */
export const parcelName = (s: Pick<Shipment, "display_id" | "parcel">) =>
  `#${s.display_id}` +
  (s.parcel.n > 0 && s.parcel.count > 1 ? ` (${s.parcel.n}/${s.parcel.count})` : "");

/** The orders of the ticked parcels, for "Print labels" (one entry per order). */
export function labelRows(rows: Shipment[]): { id: string; status: string }[] {
  const byOrder = new Map(
    rows.map((s) => [s.order_id, s.group === "delivered" ? "delivered" : "shipped"]),
  );
  return [...byOrder].map(([id, status]) => ({ id, status }));
}

export type Picked = Record<string, string>;
/** One choice of the area lookup. */
export type AreaStep = {
  /** Its name in `Picked`; for a courier that needs a destination, the destination's own name. */
  key: string;
  label: Text;
  /** Staff type a post code first (kept as `<key>_post`), then choose from its areas. */
  postCode?: true;
  /** What is kept of the chosen area: its id for a price, its name for a booking. */
  value: "id" | "name";
  /** The query for GET /admin/couriers/:code/areas, or null until the step can be asked. */
  query: (p: Picked) => Record<string, string> | null;
};
export type Lookup = {
  steps: AreaStep[];
  /** The price depends on the weight and on the cash to collect. */
  asks: boolean;
  /** The query for GET /admin/couriers/:code/quote, or null until enough is chosen. */
  quote: (p: Picked, parcel: { cod: number; kg: number }) => Record<string, string> | null;
};

const CITY: Text = { en: "City", bn: "শহর" };
const AREA: Text = { en: "Area", bn: "এলাকা" };
const byPostCode = (key: string) => (p: Picked) =>
  /^\d{4}$/.test(p[`${key}_post`] ?? "") ? { post_code: p[`${key}_post`]! } : null;

/** Each courier's own query names (lib/courier-api/<courier>.ts). Steadfast has no lookups. */
export const LOOKUPS: Record<string, Lookup> = {
  pathao: {
    steps: [
      { key: "city", label: CITY, value: "id", query: () => ({}) },
      {
        key: "zone",
        label: { en: "Zone", bn: "জোন" },
        value: "id",
        query: (p) => (p.city ? { city_id: p.city } : null),
      },
      {
        key: "area",
        label: { en: "Area (not needed for the price)", bn: "এলাকা (খরচ জানতে লাগে না)" },
        value: "id",
        query: (p) => (p.zone ? { zone_id: p.zone } : null),
      },
    ],
    asks: true,
    quote: (p, { cod, kg }) =>
      p.city && p.zone
        ? {
            recipient_city: p.city,
            recipient_zone: p.zone,
            cod_amount: String(cod),
            ...(kg && { item_weight: String(kg) }),
          }
        : null,
  },
  redx: {
    steps: [
      {
        key: "delivery",
        label: { en: "Delivery area", bn: "ডেলিভারির এলাকা" },
        postCode: true,
        value: "id",
        query: byPostCode("delivery"),
      },
      {
        key: "pickup",
        label: { en: "Pickup area (the shop's)", bn: "পিকআপের এলাকা (দোকানের)" },
        postCode: true,
        value: "id",
        query: byPostCode("pickup"),
      },
    ],
    asks: true,
    quote: (p, { cod, kg }) =>
      p.delivery && p.pickup
        ? {
            delivery_area_id: p.delivery,
            pickup_area_id: p.pickup,
            cash_collection_amount: String(cod),
            ...(kg && { weight: String(Math.round(kg * 1000)) }),
          }
        : null,
  },
  ecourier: {
    steps: [
      { key: "city", label: CITY, value: "name", query: () => ({}) },
      {
        key: "thana",
        label: { en: "Thana", bn: "থানা" },
        value: "name",
        query: (p) => (p.city ? { city: p.city } : null),
      },
      {
        key: "zip",
        label: { en: "Post code", bn: "পোস্ট কোড" },
        value: "name",
        query: (p) => (p.city && p.thana ? { city: p.city, thana: p.thana } : null),
      },
      {
        key: "area",
        label: AREA,
        value: "name",
        query: (p) => (p.zip ? { postcode: p.zip } : null),
      },
    ],
    asks: false, // the charge of the account's package
    quote: () => ({}),
  },
};

/** The couriers switched on whose prices or areas can be asked from here. */
export const lookupCouriers = (couriers: Courier[]) =>
  couriers.filter(
    (c) =>
      c.api && LOOKUPS[c.code] && (c.actions?.includes("quote") || c.actions?.includes("areas")),
  );

/**
 * The lists to choose a parcel's destination from, when the courier needs one and has them. Null:
 * staff type it, as on the order page.
 */
export function destinationSteps(courier: Courier): AreaStep[] | null {
  const steps = LOOKUPS[courier.code]?.steps ?? [];
  const known = (courier.destination ?? []).every((k) => steps.some((s) => s.key === k));
  return courier.destination?.length && known && courier.actions?.includes("areas") ? steps : null;
}

/** `picked` with one choice changed; the later choices depended on it, so they are dropped. */
export function pick(steps: AreaStep[], picked: Picked, key: string, value: string): Picked {
  const next = { ...picked, [key]: value };
  const at = steps.findIndex((s) => s.key === key);
  if (steps[at]?.postCode) return next; // two areas of a price, each with its own post code
  for (const later of steps.slice(at + 1)) delete next[later.key];
  return next;
}
