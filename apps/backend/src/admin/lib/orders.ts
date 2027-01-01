import { openAmount } from "../../lib/open-amount";
import { didNotArrive } from "../../lib/parcel-state";
import type { Text } from "./i18n";

// Order helper widget (#340, #342, #343 launch parts; manual courier = N1 #624). Lead decision
// 3 Dec: COD call notes in order `metadata.cod_call` (appended by the server, POST
// /admin/orders/:id/cod-call), pickup in `metadata.pickup_ready`, manual
// courier = core shipment labels + the courier name on the fulfilment (`fulfillment.metadata.courier`,
// written by a backend hook from the shipment's `additional_data.courier`, because Medusa's
// shipment workflow drops shipment `metadata`).

export type Metadata = Record<string, unknown> | null | undefined;

export const COD_PROVIDER = "pp_system_default"; // same id as lib/seed-store.ts
export const SHOWROOM_PROVIDER = "pp_showroom_default"; // "Pay at showroom", lib/seed-store.ts
export const STORE_PICKUP = "store-pickup"; // shipping option type code, lib/seed-store.ts

/** A courier from GET /admin/couriers (#702); code "other" lets staff type the name. */
export type Courier = {
  code: string;
  name: string;
  tracking_url_template: string | null;
  /** The courier can be booked from the order page (its API connector is switched on). */
  api?: boolean;
  /** What else the courier's API can do from here, e.g. "cancel". */
  actions?: string[];
  /** What the courier needs for every parcel, in its own names, e.g. ["city", "thana"]. */
  destination?: string[];
  /** Bookings go to the courier's test server: no parcel, nothing told to the customer. */
  sandbox?: boolean;
};

/** Labels for the destination fields a courier asks for; an unknown field shows its own name. */
export const DESTINATION_LABELS: Record<string, { en: string; bn: string }> = {
  city: { en: "City", bn: "শহর" },
  thana: { en: "Thana", bn: "থানা" },
  area: { en: "Area", bn: "এলাকা" },
  zip: { en: "Post code", bn: "পোস্ট কোড" },
};

/** The destination to send with a booking, or null while a field the courier needs is empty. */
export function bookingDestination(
  courier: Courier | undefined,
  typed: Record<string, string>,
): Record<string, string> | null | undefined {
  if (!courier?.destination?.length) return undefined;
  const entries = courier.destination.map((k) => [k, (typed[k] ?? "").trim()] as const);
  return entries.every(([, v]) => v) ? Object.fromEntries(entries) : null;
}

/** The courier's name on the booking and cancel buttons: "RedX (test)" in sandbox mode. */
export function courierLabel(c: Courier): Text {
  return c.sandbox
    ? { en: `${c.name} (test)`, bn: `${c.name} (টেস্ট)` }
    : { en: c.name, bn: c.name };
}

/** The tracking number of a parcel booked on a courier's test server; null for a real parcel. */
export function sandboxNumber(f: Fulfillment): string | null {
  const b = f.metadata?.courier_booking as
    { sandbox?: boolean; tracking_number?: string } | undefined;
  return b?.sandbox ? (b.tracking_number ?? "") : null;
}
export const OTHER_COURIER = "other";
/** The shop's own people bring it (lib/couriers.ts OWN_DELIVERY): no tracking number. */
export const OWN_DELIVERY = "own_delivery";
export const OWN_DELIVERY_NAME: Text = { en: "Own delivery", bn: "নিজস্ব ডেলিভারি" };

/** The courier chosen when the form opens: the first one bookable by API, else the first. */
export function defaultCourier(couriers: Courier[]): string {
  return (couriers.find((c) => c.api) ?? couriers[0])?.code ?? "";
}

/** Parcel statuses reported by a courier API (lib/courier-api/provider.ts). */
export const COURIER_STATUS: Record<string, Text> = {
  packed: { en: "Booked, waiting for pickup", bn: "বুক হয়েছে, পিকআপের অপেক্ষায়" },
  handed_to_courier: { en: "Handed to courier", bn: "কুরিয়ারে দেওয়া হয়েছে" },
  in_transit: { en: "In transit", bn: "পথে আছে" },
  at_hub: { en: "At the courier hub", bn: "কুরিয়ারের হাবে আছে" },
  out_for_delivery: { en: "Out for delivery", bn: "ডেলিভারি দিতে বের হয়েছে" },
  delivered: { en: "Delivered", bn: "ডেলিভারি হয়েছে" },
  failed_attempt: { en: "Delivery attempt failed", bn: "ডেলিভারির চেষ্টা ব্যর্থ হয়েছে" },
  returning: { en: "Coming back to the shop", bn: "দোকানে ফেরত আসছে" },
  returned: { en: "Returned to the shop", bn: "দোকানে ফেরত এসেছে" },
  cancelled: { en: "Cancelled", bn: "বাতিল হয়েছে" },
};

/**
 * A courier API booking that got no clear answer: the parcel may exist on the courier's side, so
 * staff look up `reference` on the courier portal before booking again.
 */
export function pendingBooking(f: Fulfillment): { courier: string; reference: string } | null {
  const p = f.metadata?.courier_booking_pending as
    { courier?: string; reference?: string } | undefined;
  return p && typeof p.reference === "string"
    ? { courier: p.courier ?? "", reference: p.reference }
    : null;
}

/**
 * The reference or number of a parcel booked for a fulfilment that was cancelled since, which the
 * courier may still hold (the server's `maybeThere` rule): staff look it up before booking again.
 */
export function earlierParcel(fulfillments: Fulfillment[] | undefined): string | null {
  for (const f of fulfillments ?? []) {
    if (!f.canceled_at || didNotArrive(f)) continue;
    const pending = pendingBooking(f);
    if (pending) return pending.reference;
    const b = f.metadata?.courier_booking as
      { status?: string; tracking_number?: string } | undefined;
    if (b && !["delivered", "returned", "cancelled"].includes(b.status ?? "")) {
      return b.tracking_number ?? "";
    }
  }
  return null;
}

/** The courier's latest status for a parcel booked by API, or null (booked by hand). */
export function courierStatus(f: Fulfillment): { label: Text; raw: string | null } | null {
  const b = f.metadata?.courier_booking as { status?: string; raw_status?: string } | undefined;
  const label = b?.status ? COURIER_STATUS[b.status] : undefined;
  return label ? { label, raw: b?.raw_status ?? null } : null;
}

/**
 * The courier of a parcel booked by API that can still be cancelled from here: the courier's API
 * can cancel and the parcel is not delivered, returned or cancelled yet. Null otherwise.
 */
export function cancellableWith(f: Fulfillment, couriers: Courier[]): Courier | null {
  const b = f.metadata?.courier_booking as { courier?: string; status?: string } | undefined;
  if (!b?.courier || ["delivered", "returned", "cancelled"].includes(b.status ?? "")) return null;
  return couriers.find((c) => c.code === b.courier && c.actions?.includes("cancel")) ?? null;
}

/** The name saved on the shipment: the listed name, or what staff typed for "Other". */
export function courierToSave(courier: Courier | undefined, typed: string): string {
  if (!courier) return "";
  return courier.code === OTHER_COURIER ? typed.trim() : courier.name;
}

export type CodOutcome = "confirmed" | "no_answer" | "call_again" | "cancel_requested";
export const COD_OUTCOMES: Record<CodOutcome, { label: Text; color: "green" | "orange" | "red" }> =
  {
    confirmed: { label: { en: "Confirmed", bn: "কনফার্ম হয়েছে" }, color: "green" },
    no_answer: { label: { en: "No answer", bn: "ফোন ধরেননি" }, color: "orange" },
    call_again: { label: { en: "Call again later", bn: "পরে আবার কল করতে হবে" }, color: "orange" },
    cancel_requested: { label: { en: "Wants to cancel", bn: "বাতিল করতে চান" }, color: "red" },
  };

/**
 * Body for POST /admin/orders/:id/cod-call, or null until staff pick a result: there is no
 * default, so one click cannot record a call that never happened (#760).
 */
export function codCallBody(outcome: CodOutcome | null, note: string) {
  return outcome ? { outcome, note: note.trim() } : null;
}

/** One call as the server stores it; `by` is the older client-written form (staff email). */
export type CodCall = {
  at: string;
  outcome: CodOutcome;
  note: string;
  staff_id?: string;
  staff_email?: string | null;
  by?: string;
};

export function codCalls(metadata: Metadata): CodCall[] {
  const v = metadata?.cod_call;
  return Array.isArray(v) ? (v as CodCall[]) : [];
}

/** The latest call decides the order's COD state; null = nobody has called yet. */
export function codStatus(metadata: Metadata): CodOutcome | null {
  return codCalls(metadata).at(-1)?.outcome ?? null;
}

/** Who made the call: the staff email, else the staff id. */
export function callBy(call: CodCall): string {
  return call.staff_email || call.by || call.staff_id || "—";
}

/** One internal staff note as the server stores it (#755); POST /admin/orders/:id/notes. */
export type StaffNote = { text: string; staff_id: string; staff_name: string; at: string };

export const STAFF_NOTE_MAX = 1000;

export function staffNotes(metadata: Metadata): StaffNote[] {
  const v = metadata?.staff_notes;
  return Array.isArray(v) ? (v as StaffNote[]) : [];
}

/**
 * What was missing when a paid order was placed (issue 1820); written by the server at checkout.
 * Empty once it is solved (issue 2169).
 */
export function stockShort(metadata: Metadata): { title: string; short: number }[] {
  const v = metadata?.stock_short_solved ? null : metadata?.stock_short;
  return Array.isArray(v) ? (v as { title: string; short: number }[]) : [];
}

export type PickupReady = { at: string; by: string } | null;

export function pickupReady(metadata: Metadata): PickupReady {
  const v = metadata?.pickup_ready as PickupReady | undefined;
  return v && typeof v === "object" && "at" in v ? v : null;
}

/**
 * The metadata to send: only `pickup_ready`. Medusa merges metadata keys on update, so other keys
 * (e.g. `cod_call`, appended by the server) are never overwritten by a stale copy.
 */
export function withPickupReady(ready: PickupReady): { pickup_ready: PickupReady } {
  return { pickup_ready: ready };
}

/** Delivery milestones (issue 789) as staff see them; set only by POST /admin/orders/:id/tracking. */
export type Milestones = {
  packed_at: string | null;
  out_for_delivery_at: string | null;
  eta: string | null;
};

export function milestones(metadata: Metadata): Milestones {
  const t = metadata?.tracking;
  const m = (t && typeof t === "object" && !Array.isArray(t) ? t : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    packed_at: str(m.packed_at),
    out_for_delivery_at: str(m.out_for_delivery_at),
    eta: str(m.eta),
  };
}

/** The timeline is closed once the order is cancelled or a parcel was delivered (the server agrees). */
export function timelineClosed(
  status: string | null | undefined,
  fulfillments: Fulfillment[] | undefined,
): boolean {
  return (
    status === "canceled" || (fulfillments ?? []).some((f) => f.delivered_at && !f.canceled_at)
  );
}

/** Today in Dhaka, YYYY-MM-DD: the earliest ETA the server accepts. */
export const dhakaToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(now);

/**
 * The ETA as the storefront writes it ("January 15, 2030" / "15 জানুয়ারি, 2030": the shop's date
 * format, Latin digits), so the admin preview matches what the customer reads.
 */
export function etaText(eta: string, lang: "en" | "bn"): string {
  return new Intl.DateTimeFormat(lang === "bn" ? "bn-BD-u-nu-latn" : "en-BD", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  }).format(new Date(`${eta}T12:00:00+06:00`));
}

export function isCodOrder(providerIds: (string | null | undefined)[]): boolean {
  return providerIds.includes(COD_PROVIDER);
}

/**
 * Query key of one of our cards on the order page. It sits under Medusa's own key of the order on
 * purpose (issue 2090): each of Medusa's order screens (parcels, payments, edits, returns, claims,
 * exchanges) refreshes every query that starts with `["orders", "detail"]`, so the card follows
 * them without a reload and without asking the server on a timer.
 */
export const orderCardKey = (orderId: string, card: string) =>
  ["orders", "detail", orderId, card] as const;

export function isShowroomOrder(providerIds: (string | null | undefined)[]): boolean {
  return providerIds.includes(SHOWROOM_PROVIDER);
}

export function isPickupOrder(typeCodes: (string | null | undefined)[]): boolean {
  return typeCodes.includes(STORE_PICKUP);
}

export type Fulfillment = {
  id: string;
  shipped_at?: string | null;
  canceled_at?: string | null;
  delivered_at?: string | null;
  items?: { line_item_id?: string | null; quantity: number }[];
  labels?: { tracking_number: string; tracking_url: string }[];
  metadata?: Metadata;
};

/** Fulfilments packed but not yet handed to a courier. */
export function waitingForCourier(fulfillments: Fulfillment[] | undefined): Fulfillment[] {
  return (fulfillments ?? []).filter((f) => !f.shipped_at && !f.canceled_at);
}

export type Payment = {
  id: string;
  amount: number;
  captured_at?: string | null;
  canceled_at?: string | null;
  captures?: { amount: number }[] | null;
  payment_session?: { metadata?: Record<string, unknown> | null } | null;
};

/**
 * Cash on Delivery or pay-at-showroom payments nobody has recorded as received, once a parcel
 * was delivered or collected: until then the courier or the customer still holds the cash
 * (#801, #823). `amount` = all that is open; the server knows when only a part of it was collected
 * (`OpenCash`).
 */
export function cashToRecord(
  fulfillments: Fulfillment[] | undefined,
  payments: Payment[] | undefined,
): { id: string; amount: number }[] {
  const delivered = (fulfillments ?? []).some((f) => f.delivered_at && !f.canceled_at);
  return (delivered ? (payments ?? []) : [])
    .filter((p) => !p.captured_at && !p.canceled_at)
    .map((p) => ({ id: p.id, amount: openAmount(p) }));
}

/** `GET /admin/orders/:id/cash-collected`: whole taka (`openCash` in src/lib/cash-payment.ts). */
export type OpenCash = {
  open: number;
  owed: number;
  record: { kind: "first" | "rest" | "all"; amount: number };
  waiting: boolean;
  /** The delivery charge that the Owner may give up (issue 1942), or null. */
  give_up: number | null;
};

/**
 * How the order's total changed after its parcel left (issue 1845), or null when it did not:
 * - `up`: first `amount`, what was to be collected then; `other` comes after.
 * - `rest`: `other` was recorded; `amount` was added later and nobody has collected it.
 * - `down`: staff say what came in: `amount` (then the Owner refunds `other`), or only `lower`.
 */
export type CashChange =
  | { kind: "up"; amount: number; other: number }
  | { kind: "rest"; amount: number; other: number }
  | { kind: "down"; amount: number; other: number; lower: number };

export function cashChange(p: Payment, { open, owed, record }: OpenCash): CashChange | null {
  if (open > owed) return { kind: "down", amount: open, other: open - owed, lower: owed };
  const { kind, amount } = record;
  if (kind === "first" && open > amount) return { kind: "up", amount, other: open - amount };
  return kind === "rest"
    ? { kind: "rest", amount, other: Math.round(p.amount - openAmount(p)) }
    : null;
}

const FULL_LINK: Text = {
  en: "Enter a full link starting with https://",
  bn: "https:// দিয়ে শুরু হওয়া পুরো লিংক দিন",
};

export function trackingUrlError(url: string): Text | null {
  if (!url.trim()) return null;
  try {
    return ["http:", "https:"].includes(new URL(url.trim()).protocol) ? null : FULL_LINK;
  } catch {
    return FULL_LINK;
  }
}

/**
 * The server refuses other tracking numbers (issues 1619, 1710; lib/order-tracking.ts). A test there
 * holds the two together: src/lib/__tests__/order-tracking.unit.spec.ts.
 */
const TRACKING_NUMBER_MIN = 6;
const TRACKING_NUMBER = /^[\x21-\x7e]{1,64}$/;

/** Null while the field is empty (the button is off) or the number can be saved. */
export function trackingNumberError(tracking: string): Text | null {
  const number = tracking.trim();
  if (!number) return null;
  if (!TRACKING_NUMBER.test(number)) {
    return {
      en: "Use only English letters, digits and signs, no spaces, and at most 64 characters",
      bn: "শুধু ইংরেজি অক্ষর, সংখ্যা ও চিহ্ন দিন; মাঝে ফাঁকা জায়গা রাখবেন না, সর্বোচ্চ 64 অক্ষর",
    };
  }
  return number.length < TRACKING_NUMBER_MIN
    ? {
        en: `Enter the full tracking number (at least ${TRACKING_NUMBER_MIN} characters)`,
        bn: "পুরো ট্র্যাকিং নম্বর দিন (কমপক্ষে 6 অক্ষর)",
      }
    : null;
}

/**
 * A stored tracking link as an `href`, or null when it is not http(s) (security review L1):
 * labels written before the server check, or through another route, are never made a link.
 */
export function safeTrackingHref(url: string | null | undefined): string | null {
  return url && url.trim() && !trackingUrlError(url) ? url.trim() : null;
}

/** Body for core POST /admin/orders/:id/fulfillments/:fid/shipments (as Medusa's own form). */
export function shipmentBody(f: Fulfillment, courier: string, tracking: string, url: string) {
  return {
    items: (f.items ?? [])
      .filter((i) => !!i.line_item_id)
      .map((i) => ({ id: i.line_item_id!, quantity: i.quantity })),
    labels: [{ tracking_number: tracking.trim(), tracking_url: url.trim(), label_url: "" }],
    additional_data: { courier: courier.trim() },
  };
}

/** A courier's name as the server gives it: a brand name, except for own delivery. */
export const courierText = (name: string): Text =>
  name === OWN_DELIVERY_NAME.en ? OWN_DELIVERY_NAME : { en: name, bn: name };

/** Body for the same route when the shop's own people bring it: no label, who carries it if known. */
export function ownDeliveryBody(f: Fulfillment, carriedBy: string, checked = false) {
  const { items } = shipmentBody(f, "", "", "");
  const carried_by = carriedBy.trim();
  return {
    items,
    labels: [],
    additional_data: {
      courier: OWN_DELIVERY,
      ...(carried_by && { carried_by }),
      ...(checked && { checked }),
    },
  };
}

/** The courier name saved on a shipped fulfilment, if any. */
export function courierName(f: Fulfillment): string | null {
  const v = f.metadata?.courier;
  return typeof v === "string" && v ? v : null;
}

/** A parcel the shop's own people bring: who carries it ("" when not entered); null otherwise. */
export function ownCarrier(f: Fulfillment): string | null {
  if (f.metadata?.courier !== OWN_DELIVERY) return null;
  const v = f.metadata.carried_by;
  return typeof v === "string" ? v : "";
}

/** What the shopper typed under "Special instructions" at checkout (`metadata.note`), or null. */
export function customerNote(metadata: Metadata): string | null {
  const v = metadata?.note;
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * The customer's own cancel (issue 1554, `metadata.customer_cancel`, written by
 * POST /store/orders/:id/cancel only): when, by a signed-in customer or a guest, the optional
 * reason, and whether it was cancelled or, paid online, only asked for. null when there is none.
 */
export type CustomerCancel = {
  at: string;
  by: "customer" | "guest";
  reason: string | null;
  outcome: "cancelled" | "requested";
};

export function customerCancel(metadata: Metadata): CustomerCancel | null {
  const v = metadata?.customer_cancel as Partial<CustomerCancel> | undefined;
  if (!v || typeof v !== "object" || typeof v.at !== "string") return null;
  return {
    at: v.at,
    by: v.by === "guest" ? "guest" : "customer",
    reason: typeof v.reason === "string" && v.reason.trim() ? v.reason.trim() : null,
    outcome: v.outcome === "requested" ? "requested" : "cancelled",
  };
}

/**
 * Label of Medusa's own shipment button on the order page. Its form records no courier, so the
 * order helper hides it and staff ship from "Courier booking" (#801). The dashboard renders the
 * button without an id, so it is found by this label (Medusa's own pages stay English).
 */
export const CORE_SHIP_LABEL = "Mark as shipped";

/**
 * Medusa's own buttons that record money. The server refuses them without `payments.mark_paid`, so
 * the order helper hides them from those roles (issue 842), and on a cash on delivery order: staff
 * record that money in our own box (issue 1921). "Mark as paid" stays after the delivery, for an
 * order that an edit left without its payment before issue 1845.
 */
export const CORE_CAPTURE_LABEL = "Capture payment";
export const CORE_PAID_LABEL = "Mark as paid";

/** The core order-page buttons to hide for this order and this staff member. */
export function hiddenCoreLabels(o: {
  courierForm: boolean;
  canMarkPaid: boolean;
  cod: boolean;
  delivered: boolean;
}): string[] {
  return [
    ...(o.courierForm ? [CORE_SHIP_LABEL] : []),
    ...(o.canMarkPaid && !o.cod ? [] : [CORE_CAPTURE_LABEL]),
    ...(o.canMarkPaid && (!o.cod || o.delivered) ? [] : [CORE_PAID_LABEL]),
  ];
}

/** `GET /admin/orders/:id/advance`: whole taka (src/lib/cash-advance.ts). */
export type Advance = {
  open: number;
  /** Online money was given back: `open` is not certain. */
  refunded: boolean;
  received: number;
  packed: boolean;
  delivered: boolean;
  can: boolean;
};
