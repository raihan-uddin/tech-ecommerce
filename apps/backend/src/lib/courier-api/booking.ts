import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createOrderShipmentWorkflow,
  markOrderFulfillmentAsDeliveredWorkflow,
} from "@medusajs/medusa/core-flows";
import { AUDIT_LOG_MODULE } from "../../modules/audit-log";
import type AuditLogModuleService from "../../modules/audit-log/service";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { recordAudit, recordAuditWithRetry, type AuditActor } from "../audit/record";
import { normalizeBdMobile } from "../bd-mobile";
import { COURIERS, isOwnDelivery, parcelBooking } from "../couriers";
import { isFailedAttempt, queueParcelStatusEmail } from "../email/delivery-status-emails";
import type { PaidLess } from "../cash-payment";
import { notArrivedOf } from "../not-arrived";
import { didNotArrive } from "../parcel-state";
import { COD_PROVIDER, SHOWROOM_PROVIDER } from "../seed-store";
import { endEmptyChange } from "../order-empty-change";
import { withOrderMetadataLock } from "../order-metadata";
import { NoOrderNumberError, realOrderNumber } from "../order-number";
import { paymentFeeOf } from "../settings/schemas";
import { ecourierProvider } from "./ecourier";
import { pathaoProvider, pathaoWebhook } from "./pathao";
import {
  COURIER_ACTIONS,
  CourierError,
  FINAL_STATUSES,
  type CourierAction,
  type CourierProvider,
  type CourierStatus,
  type CourierWebhook,
  type Parcel,
  type ProviderFactory,
} from "./provider";
import { redxProvider, redxWebhook } from "./redx";
import { steadfastProvider } from "./steadfast";
import { refuseUnsettled, unsettledOf } from "../payments/unsettled-payments";

/** Couriers with an API provider, by courier code (= integrations connector slug). */
export const COURIER_PROVIDERS: Record<string, ProviderFactory> = {
  pathao: pathaoProvider,
  steadfast: steadfastProvider,
  redx: redxProvider,
  ecourier: ecourierProvider,
};

/** Status callbacks, for the couriers whose API document has one (POST /hooks/couriers/:code). */
export const COURIER_WEBHOOKS: Record<string, CourierWebhook> = {
  pathao: pathaoWebhook,
  redx: redxWebhook,
};

/**
 * What we know about a parcel booked by API, on `fulfillment.metadata.courier_booking`. Staff
 * only: the store routes drop every metadata key that is not on their allowlist.
 */
export type CourierBooking = {
  courier: string;
  consignment_id: string;
  tracking_number: string;
  status: CourierStatus;
  raw_status: string | null;
  booked_at: string;
  status_at: string;
  /** Booked on the courier's test server: no parcel exists, and the customer is told nothing. */
  sandbox?: true;
  /** A cancel got no clear answer: the parcel may be cancelled, until its status moves on. */
  cancel_unclear?: true;
  /** With status "cancelled": the status before it, so it is known if the parcel was picked up. */
  cancelled_from?: CourierStatus;
  /** A parcel that staff closed and the courier lost: when the courier was last asked about it. */
  asked_at?: string;
};
/** A courier that is switched on; `sandbox`: its calls go to the courier's test server. */
export type ActiveProvider = CourierProvider & { sandbox: boolean };

/**
 * The provider for a courier, or null while it is switched off: unknown courier, keys not all
 * saved, or mode "off". Everything in this file does nothing for a courier that is off.
 */
export async function activeProvider(
  container: MedusaContainer,
  courier: string,
): Promise<ActiveProvider | null> {
  const factory = Object.hasOwn(COURIER_PROVIDERS, courier) ? COURIER_PROVIDERS[courier]! : null;
  if (!factory) return null;
  const config = await container
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig(courier);
  return config && config.values.mode !== "off"
    ? { ...factory(config.values), sandbox: config.values.mode === "sandbox" }
    : null;
}

/** Codes of the couriers that can be booked by API right now. */
export async function activeCouriers(container: MedusaContainer): Promise<string[]> {
  return Object.keys(await courierActions(container));
}

/** The couriers switched on right now, each with the optional calls its API has. */
export async function courierActions(
  container: MedusaContainer,
): Promise<Record<string, CourierAction[]>> {
  const info = await courierInfo(container);
  return Object.fromEntries(Object.entries(info).map(([code, i]) => [code, i.actions]));
}

/**
 * The same, with what each courier needs from staff for every parcel (`destination`), and
 * `sandbox` for a courier whose bookings go to its test server.
 */
export async function courierInfo(
  container: MedusaContainer,
): Promise<
  Record<string, { actions: CourierAction[]; destination?: readonly string[]; sandbox?: true }>
> {
  const info: Awaited<ReturnType<typeof courierInfo>> = {};
  for (const code of Object.keys(COURIER_PROVIDERS)) {
    const provider = await activeProvider(container, code);
    if (!provider) continue;
    info[code] = {
      actions: COURIER_ACTIONS.filter((a) => typeof provider[a] === "function"),
      ...(provider.destination && { destination: provider.destination }),
      ...(provider.sandbox && { sandbox: true }),
    };
  }
  return info;
}

export type FulfilmentRow = {
  id: string;
  created_at: string | Date;
  shipped_at?: unknown;
  delivered_at?: unknown;
  canceled_at?: unknown;
  /** false: packed without delivery (a service, a licence). Medusa never mixes the two. */
  requires_shipping?: boolean | null;
  metadata?: Record<string, unknown> | null;
  items?: { line_item_id?: string | null; quantity: number; title?: string | null }[];
  labels?: { tracking_number?: string | null }[] | null;
};
/** An order line, for what is still to pack. */
export type PackLine = {
  quantity: number;
  requires_shipping?: boolean | null;
  metadata?: Record<string, unknown> | null;
  detail?: {
    fulfilled_quantity?: number | null;
    written_off_quantity?: number | null;
  } | null;
  id?: string;
  unit_price?: unknown;
  is_tax_inclusive?: boolean | null;
  /** A line's discount, saved once for every version of the order. */
  adjustments?: { amount: unknown; version?: number }[] | null;
  tax_lines?: { rate: unknown }[] | null;
};
export type ReturnRow = {
  status: string;
  exchange_id?: string | null;
  claim_id?: string | null;
  /** `quantity`: asked for; `received_quantity`: arrived, the damaged units too. */
  items?:
    | {
        item_id: string;
        quantity: unknown;
        received_quantity?: unknown;
      }[]
    | null;
};
type CashAnswers = { paid_less?: PaidLess; cash_settled_at?: string; late_for?: string } | null;

export type OrderRow = {
  id: string;
  display_id: number;
  shipping_address?: Record<string, string | null> | null;
  fulfillments?: FulfilmentRow[];
  items?: ({ id: string; unit_price: unknown } & PackLine)[];
  payment_collections?: {
    payments?: {
      id?: string;
      amount: unknown;
      provider_id?: string;
      captured_at?: unknown;
      canceled_at?: unknown;
      payment_session_id?: string;
      /**
       * What cash-payment.ts and late-cash.ts keep there about the cash. Those and the cash list read it
       * themselves, all others with `withCashAnswers`. undefined = not read, null = there is none.
       */
      payment_session?: {
        metadata?: CashAnswers;
      } | null;
      captures?: { amount: unknown; created_at?: unknown }[] | null;
      refunds?: { amount: unknown }[] | null;
    }[];
    payment_sessions?:
      | {
          id: string;
          provider_id: string;
          status: string;
          data?: Record<string, unknown> | null;
        }[]
      | null;
  }[];
  /** The order's present version: one more after every change. */
  version?: number;
  returns?: ReturnRow[] | null;
  /** Medusa's own sum: `pending_difference` is the order total less all money in and out. */
  summary?: { pending_difference?: unknown } | null;
};

/**
 * What `parcelCod` reads, for query.graph on "order". Never a payment's `payment_session` here: with it
 * Medusa leaves out every payment whose session was deleted, as of an online payment the customer gave up.
 * `withCashAnswers` adds it: without it a parcel beside a delivered one says "Check".
 */
export const PARCEL_COD_FIELDS = [
  "id",
  "version",
  "summary.*",
  "fulfillments.id",
  "fulfillments.created_at",
  "fulfillments.shipped_at",
  "fulfillments.delivered_at",
  "fulfillments.canceled_at",
  "fulfillments.requires_shipping",
  "fulfillments.metadata",
  "items.quantity",
  "items.requires_shipping",
  "items.metadata",
  "items.detail.fulfilled_quantity",
  "items.detail.written_off_quantity",
  "items.id",
  "items.unit_price",
  "items.is_tax_inclusive",
  "items.adjustments.amount",
  "items.adjustments.version",
  "items.tax_lines.rate",
  "returns.status",
  "returns.exchange_id",
  "returns.claim_id",
  // All of it: Medusa leaves out a return's `items.quantity` when the order's is read too.
  "returns.items.*",
  "payment_collections.payments.amount",
  "payment_collections.payments.provider_id",
  "payment_collections.payments.captured_at",
  "payment_collections.payments.canceled_at",
  "payment_collections.payments.captures.amount",
  "payment_collections.payments.captures.created_at",
  "payment_collections.payments.refunds.amount",
  "payment_collections.payments.payment_session_id",
  "payment_collections.payment_sessions.id",
  "payment_collections.payment_sessions.provider_id",
  "payment_collections.payment_sessions.status",
  "payment_collections.payment_sessions.data",
];

/**
 * Adds to orders read with `PARCEL_COD_FIELDS` what staff said about their cash (`payment_session`), which
 * only matters once a parcel is delivered. Read apart, and also from a deleted session.
 */
export async function withCashAnswers<
  T extends Pick<OrderRow, "fulfillments" | "payment_collections">,
>(container: MedusaContainer, orders: T[]): Promise<T[]> {
  const cash = orders
    .filter((o) => o.fulfillments?.some((f) => f.delivered_at))
    .flatMap((o) => o.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .filter((p) => p.provider_id === COD_PROVIDER);
  const id = [...new Set(cash.flatMap((p) => p.payment_session_id ?? []))];
  const sessions = id.length
    ? await container
        .resolve(Modules.PAYMENT)
        .listPaymentSessions({ id }, { select: ["id", "metadata"], take: null, withDeleted: true })
    : [];
  const byId = new Map(sessions.map((s) => [s.id, { metadata: s.metadata as CashAnswers }]));
  for (const p of cash) p.payment_session = byId.get(p.payment_session_id ?? "") ?? null;
  return orders;
}

const ORDER_FIELDS = [
  ...PARCEL_COD_FIELDS,
  "display_id",
  "shipping_address.*",
  "fulfillments.items.line_item_id",
  "fulfillments.items.quantity",
  "fulfillments.items.title",
];

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message);

/** The booking saved on the parcel, whoever brings it now. */
const savedBooking = (f: { metadata?: Record<string, unknown> | null }): CourierBooking | null => {
  const b = f.metadata?.courier_booking as CourierBooking | undefined;
  return b && typeof b === "object" && typeof b.consignment_id === "string" ? b : null;
};

/**
 * The parcel's booking with a courier's API, or null. A booking left on an own delivery was
 * cancelled at the courier before the shop's own people took the parcel: it no longer counts, for
 * the cash either.
 */
export function bookingOf(f: { metadata?: Record<string, unknown> | null }): CourierBooking | null {
  return isOwnDelivery(f.metadata?.courier) ? null : savedBooking(f);
}

/**
 * A booking attempt whose outcome is unknown (`fulfillment.metadata.courier_booking_pending`):
 * written before the courier is called, removed when it books or clearly refuses. While it is
 * there the parcel may exist on the courier's side, so booking again needs staff to check first.
 */
export type PendingBooking = { courier: string; reference: string; at: string };

export function pendingOf(f: { metadata?: Record<string, unknown> | null }): PendingBooking | null {
  const p = f.metadata?.courier_booking_pending as PendingBooking | undefined;
  return p && typeof p === "object" && typeof p.reference === "string" ? p : null;
}

/** How long a booking or cancel waits for another one of the same order (a courier may be slow). */
const ORDER_LOCK_WAIT_S = 60;

/**
 * Every booking and cancel runs in here. The order's lock comes first (which parcel collects the
 * Cash on Delivery money depends on the order's other parcels), then the parcel's own, then in
 * `cancelBooking` the status lock. Always in that order, so they cannot deadlock.
 */
export function withBookingLock<T>(
  container: MedusaContainer,
  ids: { orderId: string; fulfillmentId: string },
  job: () => Promise<T>,
): Promise<T> {
  const locking = container.resolve(Modules.LOCKING);
  const wait = { timeout: ORDER_LOCK_WAIT_S };
  return locking.execute(
    `courier-order:${ids.orderId}`,
    () => locking.execute(`courier-booking:${ids.fulfillmentId}`, job, wait),
    wait,
  );
}

/** Shown in Bangla too: admin/lib/sdk.ts has the same sentences as keys. */
export const COD_UNSURE =
  "It is not certain how much cash this parcel must collect: another parcel of this order was cancelled, returned, booked in test mode or got no clear answer, or the order's total or payment changed. Is cash from an earlier parcel in the shop, but not recorded yet? Record it first, then try again. If not, check with the office, then book this parcel by hand with the right amount.";
export const PARCEL_MAYBE_THERE =
  "An earlier parcel of this order was cancelled here but may still be at the courier. Check the courier portal before booking again.";
export const MODE_SWITCHED =
  "The courier was switched between test and live mode since this page was opened. Nothing was booked: check the button and click it again.";
export const OTHER_MODE =
  "This parcel was booked while the courier was in the other mode (test or live). Switch the mode back to go on with it, or handle it by hand on the courier's website.";

/**
 * A parcel booked for a fulfilment that was cancelled since, which the courier may still hold: its
 * booking got no answer, or was never cancelled there. Booking the goods again could send two. Not one
 * that staff said came back or is lost.
 */
function maybeThere(order: Pick<OrderRow, "fulfillments">, f: { id: string }) {
  for (const x of order.fulfillments ?? []) {
    if (x.id === f.id || !x.canceled_at || didNotArrive(x)) continue;
    const pending = pendingOf(x);
    const b = bookingOf(x);
    if (pending) return { ...pending, fulfillment_id: x.id };
    if (b && !FINAL_STATUSES.includes(b.status)) {
      return { courier: b.courier, reference: b.tracking_number, fulfillment_id: x.id };
    }
  }
  return null;
}

/** Shown in Bangla too: admin/lib/sdk.ts has the same sentence as a key. */
export const OWN_UNCHECKED =
  "A courier may still have a booking for a parcel of this order. Check the courier portal and cancel it there if needed. Then confirm it here before your own team brings the parcel.";

/**
 * What a courier may still hold when this parcel is to be sent another way: its own booking
 * without an answer, or an earlier parcel of the order (`maybeThere`). null = nothing.
 */
export async function courierMayHold(
  container: MedusaContainer,
  orderId: string,
  f: Pick<FulfilmentRow, "id" | "metadata">,
) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: [
      "fulfillments.id",
      "fulfillments.shipped_at",
      "fulfillments.canceled_at",
      "fulfillments.metadata",
    ],
    filters: { id: orderId },
  });
  const order = data[0] as unknown as Pick<OrderRow, "fulfillments"> | undefined;
  return pendingOf(f) ?? (order ? maybeThere(order, f) : null);
}

/** Shown in Bangla too: admin/lib/sdk.ts has the same sentence as a key. */
export const BOOKING_UNDER_WAY =
  "This parcel is being booked with a courier right now. Wait two minutes, open the order again, and mark it shipped by hand only if it was not booked.";
/** Both languages: the order page's own Cancel shows the server's text as it is. */
export const CANCEL_WHILE_BOOKING =
  "This parcel is being booked with a courier right now. Wait two minutes, open the order again and look whether it was booked before you cancel it. / এই পার্সেলটি এই মুহূর্তে কুরিয়ারে বুক করা হচ্ছে। দুই মিনিট অপেক্ষা করে অর্ডারটি আবার খুলুন, বুক হয়েছে কি না দেখে তারপর বাতিল করুন।";
const ALREADY_GONE = "This parcel is already shipped or cancelled.";
/** The parcel left another way while the courier took its time to say yes. */
export const acceptedTooLate = (tracking: string) =>
  `The courier accepted booking ${tracking}. Cancel it there.`;
/** Longer than the slowest booking: Pathao with every token request timed out and tried again. */
const BOOKING_MS = 130_000;

/** Shown in Bangla too, whatever the number: admin/lib/sdk.ts has the same sentence. */
export const alreadyBooked = (tracking: string) =>
  `This parcel is already booked with a courier (${tracking}). Mark it shipped with exactly that tracking number. To send it another way, cancel it on the courier's website, cancel this parcel here and pack it again.`;

export const TEST_BOOKED =
  "This parcel has a test booking that was not finished. Click the courier's Book button to finish it, or cancel this parcel here and pack it again.";

/** Being booked right now: no answer yet, or answered and about to be marked shipped. */
export function bookingUnderWay(f: Pick<FulfilmentRow, "metadata">, now = Date.now()): boolean {
  const recent = (at: string) => now - +new Date(at) < BOOKING_MS;
  const pending = pendingOf(f);
  const booking = bookingOf(f);
  return (
    (!!pending && recent(pending.at)) ||
    (!!booking && booking.status !== "cancelled" && recent(booking.booked_at))
  );
}

const courierLabel = (code: string) => COURIERS.find((c) => c.code === code)?.name ?? code;

/** The courier a parcel is booked with, as customers see it. null = none, or cancelled there. */
export function bookedCourier(f: Pick<FulfilmentRow, "metadata">): string | null {
  const b = bookingOf(f);
  return b && b.status !== "cancelled" ? courierLabel(b.courier) : null;
}

/**
 * Why a parcel cannot be marked shipped by hand with these tracking numbers, or null. A booking
 * under way (no answer yet, or answered and about to be marked shipped) comes first. A booking
 * that was never marked shipped (the server stopped in between) is a parcel at the courier with
 * the cash on it, so only its own number may go on: another one would be a second parcel. A test
 * booking's number is no real parcel and must never reach the customer.
 */
export function refuseHandShipping(
  f: Pick<FulfilmentRow, "metadata">,
  trackingNumbers: string[],
  now = Date.now(),
): string | null {
  if (bookingUnderWay(f, now)) return BOOKING_UNDER_WAY;
  const booking = bookingOf(f);
  if (!booking || booking.status === "cancelled") return null;
  if (booking.sandbox) return TEST_BOOKED;
  return trackingNumbers.length > 0 && trackingNumbers.every((n) => n === booking.tracking_number)
    ? null
    : alreadyBooked(booking.tracking_number);
}

const oldestFirst = (x: FulfilmentRow, y: FulfilmentRow) =>
  +new Date(x.created_at) - +new Date(y.created_at) || (x.id < y.id ? -1 : 1);

/**
 * Where a fulfilment stands among the order's parcels: `n` of `count` (cancelled ones left out,
 * oldest first). What it collects is `parcelCod`.
 */
export function parcelOf(order: Pick<OrderRow, "fulfillments">, f: { id: string }) {
  const parcels = (order.fulfillments ?? []).filter((x) => !x.canceled_at).sort(oldestFirst);
  const n = parcels.findIndex((x) => x.id === f.id) + 1;
  return { n, count: parcels.length };
}

/**
 * The reference the courier gets and the label shows: "1042", or "1042-2" for the second parcel.
 * Refused for an order without a number (issue 2271). Packing refuses it too, before this.
 */
export function parcelReference(
  order: Pick<OrderRow, "display_id" | "fulfillments">,
  f: { id: string },
) {
  if (realOrderNumber(order.display_id) === null) throw new NoOrderNumberError();
  const { n } = parcelOf(order, f);
  return n > 1 ? `${order.display_id}-${n}` : String(order.display_id);
}

export type CodOrder = Pick<
  OrderRow,
  "fulfillments" | "payment_collections" | "summary" | "returns" | "version"
> & {
  items?: PackLine[];
};

/**
 * Whether units of a line are not in a parcel yet. Units removed from the order are no longer in
 * `quantity`; the online-payment fee line is never packed.
 */
export const isUnpacked = (i: PackLine) =>
  !paymentFeeOf(i) &&
  Number(i.quantity) -
    Number(i.detail?.fulfilled_quantity ?? 0) -
    Number(i.detail?.written_off_quantity ?? 0) >
    0;

/** The parcel is brought to the customer, not a part packed without delivery (a service). */
export const delivers = (f: FulfilmentRow) => f.requires_shipping !== false;
/** Products to deliver that are not packed yet: their parcel is still to come. */
export const deliveryToCome = (order: CodOrder) =>
  (order.items ?? []).some((i) => i.requires_shipping === true && isUnpacked(i));

/**
 * The cash a parcel was sent out to collect (`fulfillment.metadata.cod_amount`, whole taka), saved
 * when it was booked by API, marked shipped by hand, or marked delivered without either, and
 * never changed after. null = it has not left yet, the amount was not certain then, or it left
 * before the store kept it.
 */
export function sentCod(f: FulfilmentRow): number | null {
  const v = f.metadata?.cod_amount;
  return typeof v === "number" && v >= 0 ? v : null;
}

/**
 * The booking a parcel goes, or went, out with. One that was cancelled at the courier before the parcel
 * left by hand says nothing about its cash (`parcelBooking`).
 */
export const carriedBy = (f: FulfilmentRow) => (parcelBooking(f) ? bookingOf(f) : null);

/**
 * A parcel that never left the shop, also one cancelled here, after its booking was cancelled at the
 * courier: that booking, and the cash it was to collect, are about no parcel any more.
 */
export const inShop = (f: FulfilmentRow) =>
  f.shipped_at || f.delivered_at ? f : withoutCancelled(f);
/** The booking to print on the parcel's label. */
export const labelBooking = (f: FulfilmentRow) => carriedBy(inShop(f));

/** It was handed over: marked shipped, or booked by API. */
const left = (f: FulfilmentRow) => !!f.shipped_at || !!carriedBy(f);

/** It left, or the customer has it: handed over without being marked shipped first (issue 1890). */
const handedOver = (order: CodOrder, f: FulfilmentRow) =>
  left(f) || (!!f.delivered_at && canHoldCash(order, f));

/** Booked, but it will not collect the cash after all. */
function comingBack(f: FulfilmentRow): boolean {
  const b = carriedBy(f);
  return !!b && ["cancelled", "returning", "returned"].includes(b.status);
}
/** A cancel got no clear answer: it may or may not collect the cash. */
const cancelUnclear = (f: FulfilmentRow) => !!carriedBy(f)?.cancel_unclear;

/**
 * The parcel left, or may have, with cash to collect, or brought it in (also a pickup handed over).
 * Not one that was sent out to collect nothing, is coming back, did not arrive, was booked in test
 * mode, or never has the cash (`canHoldCash`).
 */
const hasCashOut = (order: CodOrder, f: FulfilmentRow): boolean =>
  sentCod(f) !== 0 &&
  !didNotArrive(f) &&
  canHoldCash(order, f) &&
  (f.canceled_at
    ? !!pendingOf(f) || (!!carriedBy(f) && !comingBack(f) && !carriedBy(f)!.sandbox)
    : !!pendingOf(f) || !!f.delivered_at || (left(f) && !comingBack(f) && !carriedBy(f)?.sandbox));

/** The parcels that are out with cash, or may be, or brought it in. */
export const cashParcels = (order: CodOrder) =>
  (order.fulfillments ?? []).map(inShop).filter((f) => hasCashOut(order, f));
/** One of them is not delivered yet: its courier has been told an amount, so no advance any more. */
export const cashOnItsWay = (order: CodOrder): boolean =>
  cashParcels(order).some((f) => !f.delivered_at);
export const cashMayBeOut = (order: CodOrder): boolean => cashParcels(order).length > 0;

/**
 * The order's parcels, each as it is now (`inShop`); a cancelled one only while a courier may still
 * hold a parcel for it, so not after its booking was cancelled there. Not one that staff said came
 * back or is lost (lib/parcel-not-arrived.ts).
 */
const parcelsOf = (order: CodOrder) =>
  (order.fulfillments ?? [])
    .filter(
      (f) =>
        !f.canceled_at ||
        (!didNotArrive(f) &&
          (!!pendingOf(f) || (!!carriedBy(f) && carriedBy(f)!.status !== "cancelled"))),
    )
    .map(inShop);

/**
 * What the goods are worth that a customer sends back for an accepted exchange or claim and that have
 * not arrived. Medusa takes them off its balance only when they arrive, but the customer does not owe
 * them. Not for a plain return: nothing is sent out for it, and its cash stays as it was.
 */
function valueComingBack(order: Pick<CodOrder, "items" | "returns" | "version">): number {
  // Counted from these returns: a line can have units of a plain return beside them.
  const units = new Map<string, number>();
  for (const r of order.returns ?? []) {
    if (!r.exchange_id && !r.claim_id) continue;
    if (!["requested", "partially_received"].includes(r.status)) continue;
    for (const i of r.items ?? []) {
      const coming = Number(i.quantity) - Number(i.received_quantity ?? 0);
      units.set(i.item_id, (units.get(i.item_id) ?? 0) + coming);
    }
  }
  return (order.items ?? [])
    .filter((i) => units.has(i.id!))
    .reduce((sum, i) => {
      const discount = (i.adjustments ?? [])
        .filter((a) => a.version === order.version)
        .reduce((n, a) => n + Number(a.amount), 0);
      const tax = i.is_tax_inclusive
        ? 0
        : (i.tax_lines ?? []).reduce((n, l) => n + Number(l.rate), 0);
      const unit = (Number(i.unit_price) - discount / Number(i.quantity)) * (1 + tax / 100);
      return sum + unit * units.get(i.id!)!;
    }, 0);
}

/** What the customer still owes; below 0 = paid too much. NaN when the balance was not read. */
export const balanceOf = (order: Pick<CodOrder, "items" | "returns" | "summary" | "version">) =>
  Number(order.summary?.pending_difference ?? NaN) - valueComingBack(order);

/** Paid by hand: opening or closing a payment calls no gateway. */
export const BY_HAND = [COD_PROVIDER, SHOWROOM_PROVIDER];

/**
 * Money of another method than `own` may still arrive: a payment that is not received and not
 * cancelled, or an online one that was started and has no answer yet, or that the customer paid with
 * another amount (`mismatch`, set by gateway-provider.ts). Until then nobody can say how much cash is
 * due.
 */
export function otherMoneyUnsure(
  order: Pick<CodOrder, "payment_collections">,
  own = COD_PROVIDER,
): boolean {
  const collections = order.payment_collections ?? [];
  const payments = collections.flatMap((c) => c.payments ?? []);
  const answered = new Set(payments.map((p) => p.payment_session_id));
  return (
    payments.some((p) => p.provider_id !== own && !p.captured_at && !p.canceled_at) ||
    collections
      .flatMap((c) => c.payment_sessions ?? [])
      .some(
        (s) =>
          !BY_HAND.includes(s.provider_id) &&
          !answered.has(s.id) &&
          (!["error", "canceled"].includes(s.status) || !!s.data?.mismatch),
      )
  );
}

/**
 * The Cash on Delivery money of an order that is not recorded yet (an advance is taken off), or
 * null when it is not certain. It must agree with the order's balance: after an order edit or a
 * return the two differ and nobody can tell from here what the customer owes. Medusa writes a
 * refund off (a credit line), so the balance does not show one: a refund while cash is due, or of
 * everything paid, is not certain either.
 */
function openCod(order: CodOrder): { due: number | null; advance: boolean } {
  const total = (rows?: { amount: unknown }[] | null) =>
    (rows ?? []).reduce((sum, r) => sum + Number(r.amount), 0);
  const payments = (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .map((p) => {
      // A cancelled payment keeps what was received on it before (an advance, then an order edit).
      const got = p.captured_at ? Number(p.amount) : total(p.captures);
      const cod = p.provider_id === COD_PROVIDER;
      const open = p.canceled_at ? 0 : Number(p.amount) - got;
      return { cod, got, open, back: total(p.refunds) };
    });
  const sum = (key: "got" | "open" | "back", rows = payments) =>
    Math.round(rows.reduce((n, p) => n + p[key], 0));
  const cod = payments.filter((p) => p.cod);
  const due = Math.max(0, sum("open", cod));
  const advance = due > 0 && sum("got", cod) > 0;
  const balance = Math.round(balanceOf(order));
  if (sum("back") > 0 && (due > 0 || sum("back") >= sum("got"))) return { due: null, advance };
  if (balance <= 0 && sum("open") === 0) return { due: 0, advance }; // all paid, or overpaid
  if (cod.length && otherMoneyUnsure(order)) return { due: null, advance };
  // Also when the balance was not read (NaN).
  return { due: balance === sum("open") ? due : null, advance };
}

/**
 * Whether anything in the order is to be delivered, packed or not. Medusa's flag is also off for a
 * product without a shipping profile, so an order without any flag may still be sent.
 */
const hasDelivery = (order: CodOrder) =>
  (order.items ?? []).some(
    (i) =>
      i.requires_shipping === true &&
      Number(i.quantity) > Number(i.detail?.written_off_quantity ?? 0),
  ) || parcelsOf(order).some(delivers);

/**
 * Whether this parcel can hold the order's cash. In an order with something to deliver, a part
 * packed without delivery (a service, a licence) never does, unless it left with an amount before
 * this rule: a saved amount stays. In any other order every parcel can.
 */
export const canHoldCash = (order: CodOrder, f: FulfilmentRow) =>
  delivers(f) || !!sentCod(f) || !hasDelivery(order);

/** Something with cash is still to be delivered: a parcel that may collect it, or products to pack. */
export const moreToCome = (order: CodOrder): boolean =>
  deliveryToCome(order) ||
  (order.fulfillments ?? [])
    .map(inShop)
    .some(
      (f) =>
        !f.canceled_at &&
        !f.delivered_at &&
        canHoldCash(order, f) &&
        sentCod(f) !== 0 &&
        !comingBack(f),
    );

/**
 * The same, and also a parcel that comes back: what it was to collect never came in, so "Cash received"
 * does not record it. The cash list leaves an order out only for `moreToCome`: with such a parcel it says
 * "Check" (issue 499). One whose booking was cancelled in the shop (`inShop`) is in both, as never booked.
 */
export const stillToDeliver = (order: CodOrder): boolean =>
  deliveryToCome(order) ||
  (order.fulfillments ?? []).some(
    (f) => !f.canceled_at && !f.delivered_at && canHoldCash(order, f) && sentCod(inShop(f)) !== 0,
  );

/**
 * The cash of the delivered parcels, while more is still to be delivered (issue 2100). `amount`: what
 * they brought, `unrecorded`: what of it is not recorded yet. null = no cash on delivery order, nothing
 * more is to come, no parcel is delivered, or our records do not say.
 *
 * In the order of time, as money recorded while nothing is unrecorded is an advance for a later parcel:
 * a parcel left with its amount; then cash was recorded, staff said that the customer paid less, or an
 * online payment was counted instead. Later money (`late_for`) belongs to such an answer.
 */
function brought(
  order: CodOrder,
  more = stillToDeliver(order),
): { amount: number; unrecorded: number } | null {
  const cod = (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .filter((p) => p.provider_id === COD_PROVIDER);
  // At the showroom the customer pays at the counter, before or after a product is handed over.
  if (!cod.length || !more) return null;
  const done = (order.fulfillments ?? []).filter(
    (f) => !f.canceled_at && !!f.delivered_at && canHoldCash(order, f),
  );
  if (!done.length || done.some((f) => sentCod(f) === null || carriedBy(f)?.sandbox)) return null;
  const time = (at: unknown) => +new Date(at as string);
  // Some are marked as shipped only after the delivery.
  const parcels = done.map((f) => ({
    at: Math.min(time(f.delivered_at), time(f.shipped_at ?? f.delivered_at)),
    sum: sentCod(f)!,
  }));
  const recorded: { at: number; sum: number }[] = [];
  const notPaid: { at: number; sum: number }[] = [];
  let late = 0;
  for (const p of cod) {
    const { paid_less, cash_settled_at, late_for } = p.payment_session?.metadata ?? {};
    const captures = (p.captures ?? []).map((c) => ({
      at: time(c.created_at),
      sum: Number(c.amount),
    }));
    const got = captures.reduce((n, c) => n + c.sum, 0);
    if (late_for) late += got;
    else recorded.push(...captures);
    if (paid_less) {
      notPaid.push({ at: time(paid_less.at), sum: paid_less.to_collect - paid_less.paid });
    } else if (cash_settled_at) {
      notPaid.push({ at: time(cash_settled_at), sum: Number(p.amount) - got });
    }
  }
  const total = (rows: { sum: number }[]) => rows.reduce((n, r) => n + r.sum, 0);
  const unrecorded = [...parcels, ...[...recorded, ...notPaid].map((r) => ({ ...r, sum: -r.sum }))]
    .sort((a, b) => a.at - b.at)
    .reduce((n, step) => Math.max(0, n + step.sum), 0);
  return {
    amount: Math.max(0, total(parcels) - total(notPaid) + late),
    unrecorded: Math.round(unrecorded),
  };
}

/**
 * What of the delivered parcels' cash is not recorded yet; null as in `brought`. 0 = what is open now
 * is for a parcel that is still to come, as after an exchange for a dearer product.
 */
export const deliveredCash = (order: CodOrder, more?: boolean): number | null =>
  brought(order, more)?.unrecorded ?? null;

/** Whether what staff said about the cash was read with the order (`withCashAnswers`). */
const answersRead = (order: CodOrder) =>
  (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .every((p) => p.provider_id !== COD_PROVIDER || p.payment_session !== undefined);

/** What the delivered parcels of such an order brought in; null as in `brought`. */
export const broughtCash = (order: CodOrder): number | null => brought(order)?.amount ?? null;

/**
 * The one rule for "the cash this parcel's courier must collect" (read `PARCEL_COD_FIELDS`, then
 * `withCashAnswers`): the labels, the order page, the courier booking and the emails all ask here.
 * 0 = nothing. null = our records do not say: never show or send a number, nor "no cash"; staff check.
 *
 * - One parcel of the order collects all of it and the others nothing: the first one packed that
 *   is still in the order. That is known before anything is printed and does not depend on which
 *   label is printed, or which parcel leaves, first. If it is cancelled before it left, the next
 *   one that has not left takes over.
 * - A part packed without delivery never collects it when the order has something to deliver
 *   (`canHoldCash`).
 * - One that came back or is lost collects nothing any more.
 * - Parcels that are delivered and whose cash is all recorded (`deliveredCash`) are settled: what is due
 *   now is for another one, also when it is the same amount. Not known without `withCashAnswers`.
 * - What a parcel was sent out with stays with it (`sentCod`). Asked later it says the same, 0
 *   once the money is recorded, or null if the money changed on the way.
 *
 * `sandbox`: the mode the parcel is to be booked in (it does not matter once it has left). A test booking
 * collects no real money for a live one, nor the reverse.
 */
export function parcelCod(order: CodOrder, f: { id: string }, sandbox?: boolean): number | null {
  const found = (order.fulfillments ?? []).find((x) => x.id === f.id);
  if (!found) return null;
  const own = inShop(found);
  const sent = sentCod(own);
  if (sent === 0 || didNotArrive(own)) return 0;
  const { due, advance } = openCod(order);
  if (!due) return due;

  // One that left without a saved amount may have collected something.
  if (!canHoldCash(order, own)) return left(own) ? null : 0;

  // Delivered but not recorded: the courier or the shop may have the cash already.
  if (own.delivered_at || carriedBy(own)?.status === "delivered") return null;
  if (sent !== null) return sent === due ? due : null;

  const others = parcelsOf(order).filter((x) => x.id !== own.id && sentCod(x) !== 0);
  // It left without a saved amount: that can only be known for the order's only parcel.
  if (left(own)) return others.length || advance ? null : due;
  const otherMode = (x: FulfilmentRow) =>
    !!carriedBy(x) && !!carriedBy(x)!.sandbox !== (sandbox ?? false);
  const doubtful = (x: FulfilmentRow) =>
    !!x.canceled_at || !!pendingOf(x) || comingBack(x) || cancelUnclear(x) || otherMode(x);
  if (others.some(doubtful)) return null;
  if (others.some((x) => x.delivered_at && canHoldCash(order, x)) && !answersRead(order))
    return null;
  const settled = deliveredCash(order) === 0;
  const unsettled = others.filter((x) => !(settled && x.delivered_at));
  const gone = unsettled.filter((x) => handedOver(order, x));
  if (gone.length) return gone.length === 1 && sentCod(gone[0]!) === due ? 0 : null;
  return [own, ...unsettled.filter((x) => canHoldCash(order, x))].sort(oldestFirst)[0]!.id ===
    own.id
    ? due
    : 0;
}

/**
 * Cash that is due but that no parcel collects: the one that was to collect it was cancelled, is
 * coming back or was booked in test mode (no real parcel), and every other parcel already left with
 * less. The amounts of parcels on their way never change, so staff must arrange it with the
 * customer. null = not certain.
 *
 * Delivered parcels whose cash is all recorded carry nothing of what is due now (as in `parcelCod`).
 * When no other parcel carries cash, or may, a product that is still to pack takes it all.
 */
export function uncollectedCod(order: CodOrder): number | null {
  const { due } = openCod(order);
  if (!due) return due;
  const parcels = parcelsOf(order);
  if (parcels.some((f) => f.canceled_at || pendingOf(f) || cancelUnclear(f))) return null;
  // Its parcel is not packed yet, or has not left: that one takes the money.
  const holders = parcels.filter((f) => canHoldCash(order, f));
  const lost = (order.fulfillments ?? []).some((f) => didNotArrive(f) && sentCod(f) !== 0);
  const none = lost ? holders.every((f) => sentCod(f) === 0) : !holders.length;
  if (!parcels.length || (none && deliveryToCome(order))) return 0;
  if (holders.some((f) => !handedOver(order, f))) return 0;
  let carried = 0;
  const gone = parcels.filter((f) => handedOver(order, f));
  const real = gone.filter((x) => !comingBack(x) && !carriedBy(x)?.sandbox);
  const settled = deliveredCash(order, true) === 0;
  for (const f of real) {
    const sent = sentCod(f);
    if (sent === null) return null;
    if (!(settled && f.delivered_at)) carried += sent;
  }
  // In an order without anything to deliver, any product's parcel can take the cash (`canHoldCash`).
  const toPack =
    deliveryToCome(order) || (!hasDelivery(order) && (order.items ?? []).some(isUnpacked));
  if (!carried && toPack && gone.every((f) => real.includes(f) || sentCod(f) === 0)) return 0;
  return Math.max(0, due - carried);
}

/**
 * The cash a delivered parcel brought in that is not recorded on its order yet (issue 499), or
 * null when there is nothing to record: no parcel is delivered, or the one with the cash is still
 * on its way. `amount` null = our records do not say how much: staff check the order. Test bookings
 * collect no real money and are left out. Which parcels can have the cash: `canHoldCash`.
 */
export function deliveredCod(
  order: CodOrder,
): { parcel: FulfilmentRow; amount: number | null } | null {
  const { due, advance } = openCod(order);
  // Also nothing yet when what is open belongs to a parcel that is still to come.
  if (due === 0 || deliveredCash(order, moreToCome(order)) === 0) return null;
  const parcels = parcelsOf(order).filter((f) => !carriedBy(f)?.sandbox);
  const delivered = parcels.filter((f) => f.delivered_at && !f.canceled_at).sort(oldestFirst);
  if (!delivered.length) return null;
  const collects = (f: FulfilmentRow) => sentCod(f) !== 0 && canHoldCash(order, f);
  const parcel = delivered.find(collects);
  if (!parcel) {
    // These parcels collected nothing: another one that is still to be delivered has it.
    const waiting = parcels.some(
      (f) => collects(f) && !f.delivered_at && !f.canceled_at && !comingBack(f),
    );
    return waiting || deliveryToCome(order) ? null : { parcel: delivered[0]!, amount: null };
  }
  const sent = sentCod(parcel);
  // With no amount saved for this parcel, any other part makes it uncertain.
  const others = parcels.filter(
    (f) => f !== parcel && (sent === null || left(f) ? sentCod(f) !== 0 : collects(f)),
  );
  const certain =
    // 0: this parcel's cash is recorded, and what is open is for one that did not bring it.
    // Also when nothing more is to come: another one left with 0 by mistake.
    deliveredCash(order, true) !== 0 &&
    !comingBack(parcel) &&
    !cancelUnclear(parcel) &&
    (sent === null
      ? !others.length && // as in `parcelCod`
        !advance &&
        // Cancelled only after this one was handed over: that parcel's label may have had the cash.
        !(order.fulfillments ?? []).some(
          (f) =>
            f.canceled_at &&
            new Date(f.canceled_at as string) >= new Date(parcel.delivered_at as string),
        )
      : sent === due && others.every((f) => (!left(f) && !f.delivered_at) || comingBack(f)));
  return { parcel, amount: certain ? due : null };
}

/**
 * What to save as `metadata.cod_amount` when a parcel is marked shipped, read right after: the
 * amount its label shows at that moment, null = not certain. Nothing when the booking saved it, or when
 * there is nothing to say. The amount of a booking that was cancelled before is replaced.
 */
export async function codToSave(
  container: MedusaContainer,
  fulfillmentId: string,
): Promise<{ cod_amount?: number | null }> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: rows } = await query.graph({
    entity: "fulfillment",
    fields: ["id", "order.id"],
    filters: { id: fulfillmentId },
  });
  const orderId = (rows[0] as unknown as { order?: { id: string } | null } | undefined)?.order?.id;
  if (!orderId) return {};
  const { data } = await query.graph({
    entity: "order",
    fields: PARCEL_COD_FIELDS,
    filters: { id: orderId },
  });
  const [order] = await withCashAnswers(container, data as unknown as OrderRow[]);
  const own = order?.fulfillments?.find((x) => x.id === fulfillmentId);
  if (!order || !own) return {};
  const before = withoutCancelled({ ...own, shipped_at: null });
  if (sentCod(before) !== null) return {};
  const cod_amount = parcelCod(
    { ...order, fulfillments: order.fulfillments!.map((x) => (x.id === own.id ? before : x)) },
    own,
  );
  return cod_amount === null && sentCod(own) === null ? {} : { cod_amount };
}

/**
 * What to save as `metadata.cod_amount` when a parcel is marked delivered that never left (staff
 * handed it over, issue 1890), read before the delivery: the amount its label shows, null = not
 * certain. As in `codToSave`, the amount of a booking that was cancelled before is replaced. Nothing
 * when it left (its amount was saved then, or was not certain), when core refuses the delivery, and
 * when no payment of the order is Cash on Delivery: a 0 would say "collected nothing" of an order
 * that is paid at the showroom counter.
 */
export async function codAtDelivery(
  container: MedusaContainer,
  orderId: string,
  fulfillmentId: string,
): Promise<{ cod_amount?: number | null }> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: PARCEL_COD_FIELDS,
    filters: { id: orderId },
  });
  const [order] = await withCashAnswers(container, data as unknown as OrderRow[]);
  const own = order?.fulfillments?.find((x) => x.id === fulfillmentId);
  if (!order || !own || own.delivered_at || own.canceled_at) return {};
  const before = withoutCancelled(own);
  if (left(before) || sentCod(before) !== null) return {};
  const cod = (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .some((p) => p.provider_id === COD_PROVIDER && !p.canceled_at);
  if (!cod) return {};
  const cod_amount = parcelCod(
    { ...order, fulfillments: order.fulfillments!.map((x) => (x.id === own.id ? before : x)) },
    own,
  );
  return cod_amount === null && sentCod(own) === null ? {} : { cod_amount };
}

/**
 * The parcel for one fulfilment, from the order's delivery address. Refused while it is not
 * certain what it must collect: a wrong amount would be collected twice or not at all.
 */
export function parcelFor(order: OrderRow, f: FulfilmentRow, sandbox = false): Parcel {
  const a = order.shipping_address ?? {};
  const phone = normalizeBdMobile(a.phone ?? "");
  if (!phone) {
    throw invalid("The delivery address has no valid mobile number. Book this parcel by hand.");
  }
  const cod_amount = parcelCod(order, f, sandbox);
  if (cod_amount === null) throw invalid(COD_UNSURE);
  const items = f.items ?? [];
  return {
    reference: parcelReference(order, f),
    recipient_name: [a.first_name, a.last_name].filter(Boolean).join(" ").trim(),
    recipient_phone: phone,
    recipient_address: [a.address_1, a.address_2, a.city, a.province, a.postal_code]
      .filter(Boolean)
      .join(", "),
    cod_amount,
    item_quantity: items.reduce((sum, i) => sum + Number(i.quantity), 0) || 1,
    item_description: items.map((i) => `${i.quantity} × ${i.title ?? "item"}`).join(", "),
  };
}

/**
 * A parcel that has not left, without a booking that was cancelled at the courier: no parcel is
 * there, so it is booked as if for the first time and collects what is right now, not what that
 * booking was to collect. An attempt without an answer (`pendingOf`) stays.
 */
function withoutCancelled(f: FulfilmentRow): FulfilmentRow {
  if (bookingOf(f)?.status !== "cancelled") return f;
  const rest = Object.entries(f.metadata ?? {}).filter(
    ([key]) => key !== "courier_booking" && key !== "cod_amount",
  );
  return { ...f, metadata: Object.fromEntries(rest) };
}

/**
 * Books one packed fulfilment with a courier and marks it shipped with the courier's tracking
 * number: the same result as the manual form (#624), so the shipped email and tracking follow.
 * The booking is saved on the fulfilment before the shipment step, so a second click after a
 * failure there reuses it and never books the parcel twice. A booking cancelled at the courier is
 * replaced by a new one. Call it inside `withBookingLock`.
 */
export async function bookFulfilment(
  container: MedusaContainer,
  input: {
    orderId: string;
    fulfillmentId: string;
    courier: string;
    actor: AuditActor;
    /** Staff looked on the courier portal after an attempt without an answer: book again. */
    checked?: boolean;
    /** Where the parcel goes, in the courier's own names, for a courier that asks for it. */
    destination?: Record<string, string>;
    /** The mode staff saw on the button; refused when the courier was switched since. */
    sandbox?: boolean;
  },
): Promise<CourierBooking> {
  const provider = await activeProvider(container, input.courier);
  if (!provider) {
    throw invalid("This courier is not set up for booking from here. Book by hand.");
  }
  if (input.sandbox !== undefined && input.sandbox !== provider.sandbox) {
    throw invalid(MODE_SWITCHED);
  }
  const missing = (provider.destination ?? []).filter((k) => !input.destination?.[k]?.trim());
  if (missing.length) {
    throw invalid(`This courier needs the parcel's ${missing.join(", ")} in its own names.`);
  }
  // Read before the order: once it is settled, the order read after it says what is due.
  const readUnsettled = async () => (await unsettledOf([input.orderId])).get(input.orderId);
  const read = async () => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: ORDER_FIELDS,
      filters: { id: input.orderId },
    });
    const [found] = await withCashAnswers(container, data as unknown as OrderRow[]);
    const saved = found?.fulfillments?.find((x) => x.id === input.fulfillmentId);
    if (!found || !saved) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "Fulfilment not found");
    }
    if (saved.shipped_at || saved.canceled_at) throw invalid(ALREADY_GONE);
    const f = withoutCancelled(saved);
    const order: OrderRow = {
      ...found,
      fulfillments: found.fulfillments!.map((x) => (x.id === f.id ? f : x)),
    };
    return { order, f };
  };
  const unsettled = await readUnsettled();
  const { order, f } = await read();

  const fulfillments = container.resolve(Modules.FULFILLMENT);
  /** Inside the order's lock: it may have been shipped by hand or cancelled since it was read. */
  const refuseGone = async () => {
    const now = await fulfillments.retrieveFulfillment(f.id, {
      select: ["id", "shipped_at", "canceled_at"],
    });
    if (now.shipped_at || now.canceled_at) throw invalid(ALREADY_GONE);
  };
  /** The same after a new booking: unless it left with this very number, the booking is one too many. */
  const refuseLate = async (tracking: string) => {
    const now = await fulfillments.retrieveFulfillment(f.id, {
      select: ["id", "shipped_at", "canceled_at"],
      relations: ["labels"],
    });
    if (!now.shipped_at && !now.canceled_at) return;
    const used = !now.canceled_at && now.labels.some((l) => l.tracking_number === tracking);
    throw invalid(used ? ALREADY_GONE : acceptedTooLate(tracking));
  };

  let booking = bookingOf(f);
  if (booking && booking.courier !== input.courier) {
    throw invalid(alreadyBooked(booking.tracking_number));
  }
  if (booking && !!booking.sandbox !== provider.sandbox) throw invalid(OTHER_MODE);
  const isNew = !booking;
  if (!booking) {
    refuseUnsettled(unsettled);
    // Medusa merges metadata on update, so the marker is cleared with null, not by leaving it out.
    const metadata = { ...(f.metadata ?? {}), courier_booking_pending: null };
    const pending = pendingOf(f);
    if (pending && !input.checked) {
      throw invalid(
        `An earlier booking got no clear answer. Check the courier portal for reference ${pending.reference} before booking again.`,
      );
    }
    const earlier = maybeThere(order, f);
    if (earlier && !input.checked) throw invalid(PARCEL_MAYBE_THERE);
    const parcel = {
      ...parcelFor(order, f, provider.sandbox),
      declared_value: declaredValue(order, f),
      // Only what this courier asks for is sent to it.
      ...(provider.destination && {
        destination: Object.fromEntries(
          provider.destination.map((k) => [k, input.destination![k]!.trim()]),
        ),
      }),
    };
    if (pending || earlier) {
      await recordAudit(container, {
        actor: input.actor,
        action: "courier.book_again",
        entity_type: "fulfillment",
        entity_id: f.id,
        before: pending ?? earlier,
        after: { order_id: order.id, courier: input.courier, reference: parcel.reference },
      });
    }
    // Written before the courier is called: if its answer is lost, the next attempt stops above.
    const marker: PendingBooking = {
      courier: input.courier,
      reference: parcel.reference,
      at: new Date().toISOString(),
    };
    // Under the lock that shipping by hand takes: a parcel that left meanwhile is not booked too,
    // and shipping by hand is refused while this booking runs (`refuseHandShipping`). The cash is
    // read again: an advance or an edit may have changed it. After the marker an advance is refused.
    await withOrderMetadataLock(container, order.id, async () => {
      refuseUnsettled(await readUnsettled());
      const now = await read();
      const cod_amount = parcelCod(now.order, now.f, provider.sandbox);
      if (cod_amount === null) throw invalid(COD_UNSURE);
      parcel.cod_amount = cod_amount;
      await fulfillments.updateFulfillment(f.id, {
        metadata: { ...metadata, courier_booking_pending: marker },
      });
    });
    let booked;
    try {
      booked = await provider.book(parcel);
    } catch (err) {
      // A clear "no" booked nothing, so the marker goes; anything else keeps it. It says nothing
      // about an earlier attempt without an answer, so that attempt's marker is put back.
      if (!(err instanceof CourierError)) throw err;
      if (err.refused) {
        await fulfillments.updateFulfillment(f.id, {
          metadata: { ...metadata, courier_booking_pending: pending },
        });
        throw err;
      }
      throw new CourierError(
        `${err.message} The parcel may still have been booked: check the courier portal for reference ${parcel.reference} before booking again.`,
      );
    }
    const now = new Date().toISOString();
    booking = {
      courier: input.courier,
      ...booked,
      status: "packed",
      booked_at: now,
      status_at: now,
      ...(provider.sandbox && { sandbox: true }),
    };
    await fulfillments.updateFulfillment(f.id, {
      metadata: { ...metadata, courier_booking: booking, cod_amount: parcel.cod_amount },
    });
  }
  // A test booking moves the order like a real one, but its number never goes on the shipment:
  // the customer gets no shipped email and no tracking number. Staff see it on the order page.
  const real = !booking.sandbox;
  const { consignment_id, tracking_number, courier } = booking;
  // Names and the courier's ids only: no address, phone or keys.
  const audit = () =>
    recordAudit(container, {
      actor: input.actor,
      action: "courier.book",
      entity_type: "fulfillment",
      entity_id: f.id,
      after: { order_id: order.id, courier, consignment_id, tracking_number },
    });
  // The courier has the parcel now, whatever happens next. A saved booking is only finished here:
  // recorded once it is certain that it still can be.
  if (isNew) await audit();
  // Under the lock that shipping by hand holds: two shipments of one parcel at once leave the
  // order's shipped quantity wrong. The locks of `withBookingLock` are other keys, and nothing in
  // the workflow takes this one, so it is taken once.
  await withOrderMetadataLock(container, order.id, async () => {
    await (isNew && real ? refuseLate(tracking_number) : refuseGone());
    if (!isNew) await audit();
    await endEmptyChange(container, order.id, input.actor);
    await createOrderShipmentWorkflow(container).run({
      input: {
        order_id: order.id,
        fulfillment_id: f.id,
        items: (f.items ?? [])
          .filter((i) => !!i.line_item_id)
          .map((i) => ({ id: i.line_item_id!, quantity: Number(i.quantity) })),
        labels: real ? [{ tracking_number, tracking_url: "", label_url: "" }] : [],
        no_notification: !real,
        additional_data: {
          courier: courierLabel(courier),
        },
      },
    });
  });
  return booking;
}

/** No courier's status list has "lost": it stays in the courier's own words. */
export const saysLost = (raw: string | null | undefined) => /lost|damage|missing/i.test(raw ?? "");

/** How often the job asks about a parcel that staff closed (came back or lost). */
const CLOSED_ASK_MS = 24 * 60 * 60 * 1000;
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * A parcel that staff closed and that the courier was asked about (or last told us about) less
 * than a day ago: the job leaves it until the next day.
 */
export const askedToday = (
  f: Parameters<typeof didNotArrive>[0],
  booking: Pick<CourierBooking, "asked_at" | "status_at">,
  now = Date.now(),
) => didNotArrive(f) && now - +new Date(booking.asked_at ?? booking.status_at) < CLOSED_ASK_MS;

/** Fulfilments read per query by the status job. Tests make it small. */
export const statusJob = { pageSize: 200 };

/**
 * Asks the couriers for the status of every parcel booked by API that is shipped and not yet
 * delivered (last 30 days), and saves a changed status on the fulfilment. "Delivered" marks the
 * fulfilment delivered, as staff would by hand. A parcel that staff closed (`didNotArrive`) is asked
 * about once a day until the courier has a last word for it: "delivered" is still news. A parcel that fails is tried again on the next run. Does nothing while no courier API is
 * switched on. Returns how many statuses changed.
 */
export async function syncCourierStatuses(container: MedusaContainer): Promise<number> {
  const providers = new Map<string, ActiveProvider>();
  for (const code of Object.keys(COURIER_PROVIDERS)) {
    const p = await activeProvider(container, code);
    if (p) providers.set(code, p);
  }
  if (!providers.size) return 0;

  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  // Every page is read before any parcel is updated (a delivered parcel leaves the result and
  // would shift the pages), and only parcels booked by API are kept: parcels shipped by hand
  // can never crowd them out, however many there are.
  type Row = FulfilmentRow & { order?: { id: string } | null };
  const since = new Date(Date.now() - WINDOW_MS);
  const booked: Row[] = [];
  for (let skip = 0; ; skip += statusJob.pageSize) {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "fulfillment",
      fields: ["id", "metadata", "shipped_at", "canceled_at", "order.id"],
      filters: { shipped_at: { $gte: since }, delivered_at: null },
      pagination: { skip, take: statusJob.pageSize, order: { shipped_at: "DESC", id: "ASC" } },
    });
    const page = data as unknown as Row[];
    booked.push(...page.filter((f) => bookingOf(f)));
    if (page.length < statusJob.pageSize) break;
  }
  let changed = 0;
  for (const f of booked) {
    const booking = bookingOf(f);
    const provider = booking && providers.get(booking.courier);
    if (!booking || !provider || FINAL_STATUSES.includes(booking.status)) continue;
    // A closed parcel is sometimes found and delivered, and not every courier has a callback.
    if (askedToday(f, booking)) continue;
    try {
      if (await refreshStatus(container, f.id, provider)) changed++;
    } catch (err) {
      logger.warn(
        `[courier] status check failed: courier=${booking.courier} fulfillment=${f.id} ` +
          `error=${(err as Error).message}`,
      );
    }
  }
  return changed;
}

/**
 * The courier delivered a parcel that staff had closed: an entry in the order's history, once per
 * parcel, also when saving the status after it fails and the courier is asked again. False when it
 * could not be stored.
 */
async function recordLateDelivery(
  container: MedusaContainer,
  f: FulfilmentRow,
  order_id: string,
  { courier, consignment_id, tracking_number }: CourierBooking,
): Promise<boolean> {
  const entry = {
    action: "order.parcel_delivered_late",
    entity_type: "order",
    entity_id: order_id,
  };
  const written = await container
    .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
    .listAuditEntries(entry, { take: null });
  if (written.some((e) => e.after?.fulfillment_id === f.id)) return true;
  const kept = await recordAuditWithRetry(container, {
    ...entry,
    actor: { user_id: null, role: null },
    before: { fulfillment_id: f.id, state: notArrivedOf(f)?.result ?? "cancelled" },
    after: {
      fulfillment_id: f.id,
      state: "delivered",
      // What the courier may have collected; null = our records do not say.
      cod_amount: sentCod(f),
      courier,
      consignment_id,
      tracking_number,
    },
    source: "system",
  });
  return kept !== "lost";
}

/**
 * Asks the courier about one parcel booked by API and saves a changed status; "delivered" marks
 * the fulfilment delivered, as staff would by hand. True when something changed. The status job
 * and the courier's callback both come here, one at a time per parcel, and the parcel is read
 * again inside the lock, so the same news is never applied twice. The customer's email is queued
 * once the lock is free, so a slow email provider does not hold up a cancel or a callback.
 */
export async function refreshStatus(
  container: MedusaContainer,
  fulfillmentId: string,
  provider: ActiveProvider,
): Promise<boolean> {
  let news: CourierStatus | null = null;
  const locking = container.resolve(Modules.LOCKING);
  const changed = await locking.execute(`courier-status:${fulfillmentId}`, async () => {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "fulfillment",
      fields: ["id", "metadata", "shipped_at", "delivered_at", "canceled_at", "order.id"],
      filters: { id: fulfillmentId },
    });
    const f = data[0] as unknown as
      (FulfilmentRow & { delivered_at?: unknown; order?: { id: string } | null }) | undefined;
    const booking = f && bookingOf(f);
    if (!f || !booking || FINAL_STATUSES.includes(booking.status)) return false;
    // Only the server the parcel was booked on knows it: the other one may hold another parcel
    // under the same number.
    if (!!booking.sandbox !== provider.sandbox) return false;

    // Written before the courier is asked, so a courier that does not answer is asked once a day too.
    if (didNotArrive(f)) {
      booking.asked_at = new Date().toISOString();
      await container.resolve(Modules.FULFILLMENT).updateFulfillment(f.id, {
        metadata: { ...(f.metadata ?? {}), courier_booking: booking },
      });
    }
    const { status, raw_status } = await provider.track(booking.consignment_id);
    // Staff said that it came back or is lost: the order went on without it, and its cash and the
    // customer are left alone. Only the courier's last word (or "lost") is saved, so that the job
    // stops asking.
    // "Delivered" is news: the customer may have the products and the courier the cash.
    if (didNotArrive(f)) {
      if (!(status && FINAL_STATUSES.includes(status)) && !saysLost(raw_status)) return false;
      const next = status ?? booking.status;
      if (next === booking.status && raw_status === booking.raw_status) return false;
      if (next === "delivered" && f.order?.id) {
        // Not stored: the status is not saved either, so the next run asks and writes it again.
        if (!(await recordLateDelivery(container, f, f.order.id, booking))) return false;
      }
      await container.resolve(Modules.FULFILLMENT).updateFulfillment(f.id, {
        metadata: {
          ...(f.metadata ?? {}),
          courier_booking: {
            ...booking,
            ...(next === "cancelled" && { cancelled_from: booking.status }),
            status: next,
            raw_status,
            status_at: new Date().toISOString(),
          },
        },
      });
      return true;
    }
    const next = status ?? booking.status;
    if (next === booking.status && raw_status === booking.raw_status) return false;
    // Once per new wording: the parcel keeps its status until the word is added to the courier's
    // map (#486). The courier's own text, so no line breaks and no long number (a phone).
    if (status === null) {
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(
          `[courier] unknown status: courier=${booking.courier} consignment=${booking.consignment_id} ` +
            `raw=${JSON.stringify(raw_status.replace(/[+\d][\d\s-]{6,}/g, "*"))}`,
        );
    }
    if (next === "delivered" && f.order?.id && !f.delivered_at) {
      const orderId = f.order.id;
      await withOrderMetadataLock(container, orderId, () =>
        endEmptyChange(container, orderId, { user_id: null, role: null }),
      );
      await markOrderFulfillmentAsDeliveredWorkflow(container).run({
        input: { orderId, fulfillmentId: f.id },
      });
      await recordAuditWithRetry(container, {
        actor: { user_id: null, role: null },
        action: "courier.delivered",
        entity_type: "fulfillment",
        entity_id: f.id,
        // The normalised status only: the courier's own text may hold a phone number.
        after: { order_id: f.order.id, courier: booking.courier, status: next },
        source: "system",
      });
    }
    await container.resolve(Modules.FULFILLMENT).updateFulfillment(f.id, {
      metadata: {
        ...(f.metadata ?? {}),
        courier_booking: {
          ...booking,
          // The parcel moved on, so an unclear cancel is settled one way or the other.
          cancel_unclear: next === booking.status ? booking.cancel_unclear : undefined,
          ...(next === "cancelled" && { cancelled_from: booking.status }),
          status: next,
          raw_status,
          status_at: new Date().toISOString(),
        },
      },
    });
    // The customer's email for this status, once per parcel (issue 508). Delivered is queued by
    // `delivery.created` (the workflow above), not a second time here. Both couriers' "on hold" is
    // a failed attempt to the store, but nobody was at the door: the failed-attempt email waits
    // for the wording that says so, which may come after a hold.
    if (next === "failed_attempt" ? isFailedAttempt(raw_status) : next !== booking.status) {
      if (next !== "delivered") news = next;
    }
    return true;
  });
  // Never fails the job or the callback.
  if (news) {
    await queueParcelStatusEmail(container, fulfillmentId, news, "courier-status").catch((err) =>
      container
        .resolve(ContainerRegistrationKeys.LOGGER)
        .warn(`[courier] status email not queued: fulfillment=${fulfillmentId} ${err.name}`),
    );
  }
  return changed;
}

/**
 * The parcel a courier's callback names: the fulfilment of that order (our reference is the
 * order number, "1042" or "1042-2") booked with this courier under that consignment. Both must
 * match, so a callback can only ever point at a parcel the store itself booked there.
 */
export async function bookedParcel(
  container: MedusaContainer,
  courier: string,
  parcel: { consignment_id: string; reference: string },
): Promise<string | null> {
  // The order number as text: that is how Medusa's generated Order type declares the filter
  // (Postgres compares it with the integer column).
  const displayId = /^(\d{1,9})(-\d{1,3})?$/.exec(parcel.reference)?.[1];
  if (!displayId || !Number(displayId)) return null;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "order",
    fields: ["id", "fulfillments.id", "fulfillments.metadata"],
    filters: { display_id: displayId },
  });
  const order = data[0] as unknown as { fulfillments?: FulfilmentRow[] } | undefined;
  const found = (order?.fulfillments ?? []).find((f) => {
    const b = bookingOf(f);
    return (
      b?.courier === courier &&
      (b.consignment_id === parcel.consignment_id || b.tracking_number === parcel.consignment_id)
    );
  });
  return found?.id ?? null;
}

/** Shown in Bangla too: admin/lib/sdk.ts has the same sentence as a key. */
export const CANCEL_UNKNOWN =
  "The courier gave no clear answer. The parcel may or may not be cancelled: check it on the courier's website.";

/** How long a cancel waits for a status check of the same parcel (it may retry the courier). */
const STATUS_LOCK_WAIT_S = 60;

/**
 * Cancels a parcel booked by API on the courier's side, for the couriers whose API can. The
 * parcel's courier status becomes "cancelled" (final: the status job stops asking). The Medusa
 * shipment itself stays: staff decide what happens to the order. Call it inside `withBookingLock`.
 */
export async function cancelBooking(
  container: MedusaContainer,
  input: { orderId: string; fulfillmentId: string; reason: string; actor: AuditActor },
): Promise<CourierBooking> {
  // The status lock too (always after the locks of `withBookingLock`, so they cannot
  // deadlock): a status check that is under way finishes first, and none can start and write
  // an older status over "cancelled". The parcel is read inside the lock.
  return container.resolve(Modules.LOCKING).execute(
    `courier-status:${input.fulfillmentId}`,
    async () => {
      const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "order",
        fields: ["id", "fulfillments.id", "fulfillments.metadata"],
        filters: { id: input.orderId },
      });
      const order = data[0] as unknown as
        { id: string; fulfillments?: FulfilmentRow[] } | undefined;
      const f = order?.fulfillments?.find((x) => x.id === input.fulfillmentId);
      if (!order || !f) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Fulfilment not found");
      // Also a booking the courier accepted after the parcel became an own delivery.
      const booking = savedBooking(f);
      if (!booking)
        throw invalid("This parcel was not booked from here. Cancel it with the courier.");
      if (FINAL_STATUSES.includes(booking.status)) {
        throw invalid(`This parcel is already ${booking.status}.`);
      }
      const provider = await activeProvider(container, booking.courier);
      if (!provider?.cancel) {
        throw invalid("This courier cannot cancel a parcel from here. Cancel it on its website.");
      }
      if (!!booking.sandbox !== provider.sandbox) throw invalid(OTHER_MODE);
      try {
        await provider.cancel(booking.consignment_id, input.reason);
      } catch (err) {
        // Without a clear "no" (no answer, a 5xx) the courier may have cancelled it all the same.
        if (!(err instanceof CourierError) || err.refused) throw err;
        // Kept on the parcel: the order's other parcels cannot count on this one collecting.
        await container.resolve(Modules.FULFILLMENT).updateFulfillment(f.id, {
          metadata: {
            ...(f.metadata ?? {}),
            courier_booking: { ...booking, cancel_unclear: true },
          },
        });
        throw new CourierError(CANCEL_UNKNOWN);
      }
      const cancelled: CourierBooking = {
        ...booking,
        cancel_unclear: undefined,
        cancelled_from: booking.status,
        status: "cancelled",
        status_at: new Date().toISOString(),
      };
      await container.resolve(Modules.FULFILLMENT).updateFulfillment(f.id, {
        metadata: { ...(f.metadata ?? {}), courier_booking: cancelled },
      });
      // Ids only: the reason is staff's own text and stays out of the log.
      await recordAudit(container, {
        actor: input.actor,
        action: "courier.cancel",
        entity_type: "fulfillment",
        entity_id: f.id,
        before: { status: booking.status },
        after: {
          order_id: order.id,
          courier: booking.courier,
          consignment_id: booking.consignment_id,
        },
      });
      return cancelled;
    },
    { timeout: STATUS_LOCK_WAIT_S },
  );
}

export type BulkResult =
  | { fulfillment_id: string; ok: true; booking: CourierBooking }
  /** `unclear`: the courier has this parcel or may have it: no clear answer, or not finished here. */
  | { fulfillment_id: string; ok: false; message: string; unclear?: true };

/**
 * Books several packed parcels with one courier, one after the other, each exactly as the single
 * booking does (same locks, same lost-answer guard), so one failure never stops or doubles the
 * others. The couriers' own bulk calls are not used: they do not say which parcel got which id.
 */
export async function bookMany(
  container: MedusaContainer,
  input: {
    courier: string;
    sandbox?: boolean;
    parcels: {
      order_id: string;
      fulfillment_id: string;
      destination?: Record<string, string>;
    }[];
    actor: AuditActor;
  },
): Promise<BulkResult[]> {
  const results: BulkResult[] = [];
  for (const p of input.parcels) {
    try {
      const ids = { orderId: p.order_id, fulfillmentId: p.fulfillment_id };
      const booking = await withBookingLock(container, ids, () =>
        bookFulfilment(container, {
          ...ids,
          courier: input.courier,
          actor: input.actor,
          destination: p.destination,
          sandbox: input.sandbox,
        }),
      );
      results.push({ fulfillment_id: p.fulfillment_id, ok: true, booking });
    } catch (err) {
      // Not `instanceof`: an error that comes out of a workflow is a plain copy.
      const known = (e: unknown): e is Error =>
        e instanceof CourierError || MedusaError.isMedusaError(e);
      if (!known(err)) throw err;
      // A parcel that did not leave: the marker stays until the courier's answer is clear, and a
      // saved booking means the courier has it, only marking it shipped failed.
      const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "fulfillment",
        fields: ["id", "metadata"],
        filters: { id: p.fulfillment_id, shipped_at: null, canceled_at: null },
      });
      const f = data[0] as unknown as FulfilmentRow | undefined;
      results.push({
        fulfillment_id: p.fulfillment_id,
        ok: false,
        message: err.message,
        ...(f && (pendingOf(f) || bookingOf(withoutCancelled(f))) && { unclear: true }),
      });
    }
  }
  return results;
}

/** What a parcel's items are worth at the order's prices, in whole taka. */
export function declaredValue(
  order: { items?: { id: string; unit_price: unknown }[] },
  f: { items?: { line_item_id?: string | null; quantity: number }[] },
): number {
  const price = new Map((order.items ?? []).map((i) => [i.id, Number(i.unit_price) || 0]));
  return Math.round(
    (f.items ?? []).reduce(
      (sum, i) => sum + (price.get(i.line_item_id ?? "") ?? 0) * Number(i.quantity),
      0,
    ),
  );
}
