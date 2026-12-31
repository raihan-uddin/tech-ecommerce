import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { auditActor } from "./audit/actor";
import { recordAudit } from "./audit/record";
import {
  bookingUnderWay,
  CANCEL_WHILE_BOOKING,
  courierMayHold,
  OWN_UNCHECKED,
  refuseHandShipping,
} from "./courier-api/booking";
import { isOwnDelivery, OWN_DELIVERY } from "./couriers";
import { withOrderMetadataLock } from "./order-metadata";
import { NoOrderNumberError } from "./order-number";
import { endEmptyChange } from "./order-empty-change";
import { openOrderChange } from "./order-return";
import { untilAnswered } from "./until-answered";

// Order route guards from the issue 1554 and issue 230 security reviews.

/** Released after this long even if the handler never answers. */
const MAX_HOLD_MS = 60_000;

/** The order a request acts on, or undefined (unknown, or not named): the route then answers. */
type OrderIdOf = (req: MedusaRequest) => string | undefined | Promise<string | undefined>;

export const orderInPath: OrderIdOf = (req) => req.params.id;

export const orderInBody: OrderIdOf = (req) => {
  const id = (req.body as { order_id?: unknown } | undefined)?.order_id;
  return typeof id === "string" && id ? id : undefined;
};

const read = async (req: MedusaRequest, entity: string, field: string) =>
  (
    await req.scope
      .resolve(ContainerRegistrationKeys.QUERY)
      .graph({ entity, fields: [field], filters: { id: req.params.id! } })
  ).data[0] as unknown;

/** Returns, claims and exchanges each carry their order's id. */
const orderOf =
  (entity: "return" | "order_claim" | "order_exchange"): OrderIdOf =>
  async (req) =>
    ((await read(req, entity, "order_id")) as { order_id?: string } | undefined)?.order_id;

export const orderOfReturn = orderOf("return");
export const orderOfClaim = orderOf("order_claim");
export const orderOfExchange = orderOf("order_exchange");

export const orderOfPayment: OrderIdOf = async (req) =>
  (
    (await read(req, "payment", "payment_collection.order.id")) as
      { payment_collection?: { order?: { id: string } | null } | null } | undefined
  )?.payment_collection?.order?.id;

export const orderOfPaymentCollection: OrderIdOf = async (req) =>
  (
    (await read(req, "payment_collection", "order.id")) as
      { order?: { id: string } | null } | undefined
  )?.order?.id;

/**
 * Fulfilment metadata only the server writes: the parcel's cash, its courier booking, who
 * brings it (saved when it is marked shipped, with that route's checks), and that it did not arrive.
 */
const SERVER_PARCEL_KEYS = [
  "cod_amount",
  "courier_booking",
  "courier_booking_pending",
  "courier",
  "carried_by",
  "not_arrived",
];

/** The core routes that create a fulfilment take any `metadata`: those keys are dropped from it. */
export function dropServerParcelKeys(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // The core handler reads `validatedBody`, already filled from the body when this runs.
  for (const body of [req.body, req.validatedBody] as ({ metadata?: unknown } | undefined)[]) {
    const meta = body?.metadata;
    if (!meta || typeof meta !== "object") continue;
    for (const key of SERVER_PARCEL_KEYS) delete (meta as Record<string, unknown>)[key];
  }
  next();
}

/**
 * An order without a number (issue 2271) is not packed, marked as packed or ready for pickup, or
 * edited: 409. So it has no parcel, label or cash to collect, and no email about one of these is
 * lost, as none is sent without a number. `when`: only for these requests.
 */
export const refuseUnnumbered =
  (orderIdOf: OrderIdOf = orderInPath, when: (req: MedusaRequest) => boolean = () => true) =>
  async (req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) => {
    const id = when(req) && (await orderIdOf(req));
    if (!id) return next();
    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "order",
      fields: ["display_id"],
      filters: { id },
    });
    const order = data[0] as { display_id?: unknown } | undefined;
    // An unknown id is Medusa's 404.
    next(order && !(Number(order.display_id) > 0) ? new NoOrderNumberError() : undefined);
  };

/** Staff mark the order ready for pickup (`metadata.pickup_ready`, the core order route). */
export const marksPickupReady = (req: MedusaRequest) =>
  [req.body, req.validatedBody].some(
    (body) =>
      !!(body as { metadata?: Record<string, unknown> } | undefined)?.metadata?.pickup_ready,
  );

/** Staff mark the order as packed (POST /admin/orders/:id/tracking). */
export const marksPacked = (req: MedusaRequest) =>
  (req.body as { packed?: unknown } | undefined)?.packed === true;

/**
 * Holds the order's one lock (`orderMetadataLockKey`, the one the customer cancel, the customer
 * return request and the packed milestone take) until the core handler has answered. On:
 * - creating a fulfilment: not between the customer cancel's check and its cancel (L1);
 * - marking a parcel shipped or delivered and cancelling one: which parcel collects the cash is
 *   saved at that moment and depends on the order's other parcels (#495);
 * - everything that BEGINS an order change (edit, return, receiving a return, claim, exchange,
 *   transfer): core checks for an open change and then writes without a lock, so two at once
 *   could both open and one confirm the other (security review of PR 1680);
 * - adding a line to such a change: not between the check that it is empty and its end (issue 2087);
 * - confirming or cancelling such a change: with `keepCashOpenAfter` (issue 1845);
 * - payment capture and marking a collection as paid: no money is taken between a cancel's check
 *   and its end;
 * - refunds, credit lines, the staff cancel and the transfer to a guest, with `refuseOpenChange`
 *   after it.
 * A request takes this key once, and after any stock lock (`holdStockLock` runs first); the core
 * handlers behind it never take it. `execute` renews the lock while a slow gateway answers.
 */
export function holdOrderLock(orderIdOf: OrderIdOf) {
  return async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    let entered = false;
    try {
      const orderId = await orderIdOf(req);
      if (!orderId) return next();
      res.locals.lockedOrderId = orderId;
      await withOrderMetadataLock(req.scope, orderId, () => {
        entered = true;
        return untilAnswered(res, MAX_HOLD_MS, next);
      });
    } catch (err) {
      if (!entered) next(err);
    }
  };
}

/**
 * For a step that Medusa refuses while a change is open on the order: `holdOrderLock`, then a
 * change without any action is ended (issue 2087). Not on the routes that fill, confirm or cancel
 * a change.
 */
export const nextOrderStep = (orderIdOf: OrderIdOf) => [
  holdOrderLock(orderIdOf),
  async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const orderId = res.locals.lockedOrderId as string | undefined;
    if (orderId) await endEmptyChange(req.scope, orderId, auditActor(req));
    next();
  },
];

/**
 * For the steps of a form that fills, confirms or cancels a change: `holdOrderLock`, then 409 when
 * that change is no longer open, in words staff can use. Another staff member's step ended it
 * while it was empty (issue 2087), or it was confirmed or cancelled elsewhere.
 */
export const stepOfOpenChange = (
  orderIdOf: OrderIdOf,
  idField?: "return_id" | "claim_id" | "exchange_id", // none: an order edit, one per order
) => [
  holdOrderLock(orderIdOf),
  async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const orderId = res.locals.lockedOrderId as string | undefined;
    const open = orderId ? await openOrderChange(req.scope, orderId) : null;
    if (open && (idField ? open[idField] === req.params.id : open.change_type === "edit")) {
      return next();
    }
    res.status(409).json({
      type: "not_allowed",
      code: "order_change_closed",
      message:
        "Nothing was saved: this form is already closed. Reload the page and start again. / কিছু সেভ হয়নি: এই ফর্মটি আগেই বন্ধ হয়ে গেছে। পেজটি আবার লোড করে নতুন করে শুরু করুন।",
    });
  },
];

/** What staff have to finish first, by Medusa's `change_type`. */
const OPEN_CHANGE: Record<string, [en: string, bn: string]> = {
  edit: ["order edit", "অর্ডার এডিট"],
  return_request: ["return", "রিটার্ন"],
  return_receive: ["receiving returned products", "ফেরত আসা পণ্য বুঝে নেওয়া"],
  exchange: ["exchange", "এক্সচেঞ্জ"],
  claim: ["claim", "ক্লেইম"],
};

function openChangeText(type: string | undefined): string {
  // Only the other customer can accept a transfer; staff can only cancel it.
  if (type === "transfer") {
    return "This order is waiting for another customer to accept it (Transfer ownership). Wait for that, or cancel the transfer in the order's activity list first. / অর্ডারটি অন্য গ্রাহকের নামে করার অনুরোধ এখনো চলমান (Transfer ownership)। তিনি মেনে নেওয়া পর্যন্ত অপেক্ষা করুন, অথবা আগে অর্ডারের Activity তালিকা থেকে অনুরোধটি বাতিল করুন।";
  }
  const [en, bn] = OPEN_CHANGE[type ?? ""] ?? ["change", "পরিবর্তন"];
  return `One step on this order is not finished yet: ${en}. Confirm or cancel it first. / এই অর্ডারের একটি কাজ এখনো শেষ হয়নি: ${bn}। আগে সেটি কনফার্ম বা বাতিল করুন।`;
}

/**
 * After `nextOrderStep` on the core routes that write a refund, a credit line, a cancel or a guest
 * transfer, that pack, and that make a draft an order: 409 while a change is open on the order. Core saves the refund (or cancels the unpaid
 * payment) first and only then refuses its own order change, with no undo: staff see an error,
 * the refund row stays and a retry records a second one (security review of PR 1680).
 */
export async function refuseOpenChange(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  const open = orderId && (await openOrderChange(req.scope, orderId));
  if (!open) return next();
  res.status(409).json({
    type: "not_allowed",
    code: "order_change_open",
    message: openChangeText(open.change_type),
  });
}

/**
 * POST /admin/orders/:id/payment-sessions/authorize {payment_session_id}: 404 unless the session
 * belongs to the order in the path. Core never compares them, so the order's lock, and a location
 * manager's scope, would be checked on one order while another one's payment is written.
 */
export async function requireSessionOfOrder(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const id = (req.body as { payment_session_id?: unknown } | undefined)?.payment_session_id;
  if (typeof id !== "string" || !id) return next(); // core's body check answers
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment_session",
    fields: ["payment_collection.order.id"],
    filters: { id },
  });
  const session = data[0] as unknown as
    { payment_collection?: { order?: { id: string } | null } | null } | undefined;
  if (session?.payment_collection?.order?.id === req.params.id) return next();
  res.status(404).json({ type: "not_found", message: "This order has no such payment session" });
}

/**
 * Marking a parcel shipped by hand, after `holdOrderLock`: refused while a courier
 * books it, and once it is booked accepted with the booking's own number only, or two parcels with
 * the same cash could be on their way (#495). Own delivery has no number that shows staff looked
 * at the courier, so while a courier may still hold a parcel they confirm it (`checked`, audited).
 */
export async function refuseWhileBooking(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const [f] = await req.scope
    .resolve(Modules.FULFILLMENT)
    .listFulfillments(
      { id: req.params.fulfillment_id! },
      { select: ["id", "metadata", "shipped_at"] },
    );
  // `requireTrackingNumber` ran before: every label has a number. A shipped one: core says so.
  const body = req.body as {
    labels?: { tracking_number: string }[];
    additional_data?: { courier?: unknown; checked?: unknown };
  };
  const labels = body.labels ?? [];
  let refused =
    f && !f.shipped_at
      ? refuseHandShipping(
          f,
          labels.map((l) => l.tracking_number.trim()),
        )
      : null;
  if (f && !f.shipped_at && !refused && isOwnDelivery(body.additional_data?.courier)) {
    const held = await courierMayHold(req.scope, req.params.id!, f);
    if (held && body.additional_data?.checked !== true) refused = OWN_UNCHECKED;
    else if (held) {
      await recordAudit(req.scope, {
        actor: auditActor(req),
        action: "courier.own_delivery_checked",
        entity_type: "fulfillment",
        entity_id: f.id,
        before: held,
        after: { order_id: req.params.id!, courier: OWN_DELIVERY },
      });
    }
  }
  if (refused) {
    res.status(400).json({ type: "invalid_data", message: refused });
    return;
  }
  next();
}

/**
 * Cancelling a parcel, after `holdOrderLock`: refused while a courier books it, or the courier
 * would hold a parcel, with the cash on it, that the store no longer has (#495). A shipped one:
 * core says so.
 */
export async function refuseCancelWhileBooking(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const [f] = await req.scope
    .resolve(Modules.FULFILLMENT)
    .listFulfillments(
      { id: req.params.fulfillment_id! },
      { select: ["id", "metadata", "shipped_at"] },
    );
  if (!f || f.shipped_at || !bookingUnderWay(f)) return next();
  res.status(400).json({ type: "invalid_data", message: CANCEL_WHILE_BOOKING });
}

/**
 * Core routes nothing of ours uses. `POST /admin/fulfillments/:id/shipment` and `.../cancel` act on
 * a parcel past the order's lock, `refuseWhileBooking` and `refuseCancelWhileBooking` (#495); the
 * admin ships and cancels through the order's routes.
 * The other two are store routes that act on an order by id alone (security review H1): order
 * transfer (`POST /store/orders/:id/transfer/*` needs only some signed-in customer and answers with
 * the whole order) and returns (`POST /store/returns`, no sign-in at all). An order id is no secret
 * (the guest lookup hands it out while the order can be cancelled), so all of these answer 404 as if
 * they did not exist.
 */
export function refuseUnusedOrderRoute(_req: MedusaRequest, res: MedusaResponse) {
  res.status(404).json({ type: "not_found", message: "Not found" });
}
