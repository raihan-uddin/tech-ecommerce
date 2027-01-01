import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import type {
  BigNumberInput,
  ICartModuleService,
  MedusaContainer,
} from "@medusajs/framework/types";
import {
  BigNumber,
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils";
import {
  addToCartWorkflow,
  completeCartWorkflowId,
  createCartWorkflow,
} from "@medusajs/medusa/core-flows";
import { AUDIT_LOG_MODULE } from "../modules/audit-log";
import type AuditLogModuleService from "../modules/audit-log/service";
import { recordAudit } from "./audit/record";
import { CONFIRMATION_HOURS } from "./order-access";
import { packageOf, quotationLine, quotationOf } from "./builder/cart-line";
import { itemsTotalWithoutFee } from "./payment-rule";
import { askGateway, gatewayStatus, inTime } from "./payments/ask-gateway";
import { executeMayBeSent } from "./payments/execute-note";
import { tellIfPaidAndShort } from "./payments/paid-without-order";
import { sessionRef } from "./payments/gateway-provider";
import { refundOpen } from "./payments/refund-needed";
import { GATEWAYS, panelReference } from "./payments/gateways";
import { refreshPaymentCollectionInCartLock, removePaymentFee } from "./payments/payment-fee";
import { paymentFeeOf } from "./settings/schemas";
import { stopIfRedisLost } from "./redis-outage";
import { untilAnswered } from "./until-answered";

/**
 * Whose cart is it? Core Medusa lets anyone who has a cart's id read, change, take over and
 * complete it, and the order goes to the cart's customer. On a shared browser the id outlives the
 * customer's session. So a registered customer's cart answers that customer's own requests only:
 *
 * - Anyone else (a guest, another customer) gets 409 `cart_not_yours` on every cart, payment and
 *   shipping-option route, reads included, and `POST /store/carts/:id/renew` for a cart of their
 *   own with the same products (`renewCart`).
 * - With a payment at a gateway taken, or started within `RETURN_MS`, there is no new cart (409
 *   `cart_paying`): the money belongs to this one. An older payment that was never finished does
 *   not hold the cart for good: the gateway is asked once more (`settlePayment`), and unless it was
 *   paid the shopper gets a new cart. This one stays as it is, so a late payment still becomes its
 *   customer's order.
 *   Paid, but the order cannot be placed (e.g. sold out): `cart_paying` too, so that the storefront
 *   says so on the payment's return page, and staff get the reference.
 * - Paid, and the order may not be shown: 409 `cart_paid`, so the storefront can say that the
 *   payment arrived and nobody pays for the same products again. It says nothing about the order.
 * - Completing a cart with any such payment is allowed, because the session may have ended while
 *   the shopper was paying, and the backend itself asks the gateway: unpaid, nothing happens. The
 *   order is the customer's who started the payment; the answer shows it only to a guest within
 *   `RETURN_MS` of the payment's start.
 *
 * A guest's cart (no customer, or a customer record without an account) answers whoever has its id:
 * that is the only thing a guest has. An order placed from it opens for `CONFIRMATION_HOURS` that way;
 * after that every route only says that there is an order (409 `order_placed`; a read answers
 * `orderedCart`). An old cart without an order can still be completed after an online payment.
 * A completed cart can't change its customer, however old it is.
 *
 * The shopper's own cart, a guest's too, stays as it is while a payment for it is open at a gateway
 * or taken (issue 1887): a change would drop the payment, and money that arrives later would have
 * no order. Every change gets 409 `cart_payment_open`. Reading, completing and
 * `POST /store/carts/:id/cancel-payment` (`cancelOpenPayment`) go on.
 *
 * When an order cannot be saved after the money was taken, Medusa puts a new, unpaid session in the
 * place of the paid one, but keeps the payment. `moneyHeld` reads that payment: until all of it is
 * refunded, the cart takes no other payment, no change and no order. The same while staff decide
 * about money of another amount (`refundOpen`, issue 2267).
 *
 * Starting a payment, changing the cart, cancelling and placing the order take turns (issue 1999,
 * `inTurn`), so two requests at once cannot open two payments, one for a total the cart no longer
 * has, or one for a cart that was just ordered with cash on delivery (409 `cart_ordered`).
 */

export const CART_NOT_YOURS = "This cart belongs to another customer.";
export const CART_PAYING = "A payment for this cart is in progress.";
export const CART_PAYMENT_OPEN = "An online payment for this cart is open.";
export const ORDER_PLACED = "An order was placed from this cart.";
export const CART_BUSY = "This cart is already being completed by another request.";
/** "is already completed" are Medusa's words: the storefront then shows that order. */
export const CART_ORDERED = "This cart is already completed: it has an order.";
export const CART_PAID = "The payment for this cart was received.";

/** How long after a payment was started somebody may still be paying it, or coming back from it. */
export const RETURN_MS = 60 * 60 * 1000;

/** How long a renewal waits for the gateway and the order: somebody is adding to a cart. */
const SETTLE_MS = 6_000;
/** How long a renewal waits for a checkout that holds the cart, in seconds. */
const CHECKOUT_WAIT_S = 5;

/** The money is there. */
const TAKEN = new Set(["authorized", "captured"]);
/** Every session status but the finished ones without money (`error`, `canceled`). */
const IN_PROGRESS = new Set(["pending", "requires_more", "pending_authorization", ...TAKEN]);
/** Methods without a gateway: their session is "pending" from the start and holds no money. */
const OFFLINE = new Set(["pp_system_default", "pp_showroom_default"]);

type PaymentState = { provider_id: string; status: string; created_at: string | Date };
type Session = PaymentState & {
  id: string;
  data?: Record<string, unknown> | null;
};
/** A payment that was taken, as Medusa keeps it when its session is replaced. */
type TakenPayment = {
  provider_id: string;
  captures?: ({ amount: BigNumberInput } | null)[] | null;
  refunds?: ({ amount: BigNumberInput; status?: string | null } | null)[] | null;
};
type Line = {
  id: string;
  variant_id?: string | null;
  quantity: BigNumberInput;
  metadata?: Record<string, unknown> | null;
  is_discountable?: boolean | null;
  total?: BigNumberInput | null;
};
type CartRow = {
  id: string;
  completed_at?: string | Date | null;
  region_id?: string | null;
  sales_channel_id?: string | null;
  customer?: { id: string; has_account?: boolean } | null;
  payment_collection?: {
    id?: string;
    payment_sessions?: (Session | null)[] | null;
    payments?: (TakenPayment | null)[] | null;
  } | null;
  item_total?: BigNumberInput | null;
  items?: Line[] | null;
};

const ACCESS_FIELDS = [
  "id",
  "completed_at",
  "customer.id",
  "customer.has_account",
  "payment_collection.id",
  "payment_collection.payment_sessions.id",
  "payment_collection.payment_sessions.provider_id",
  "payment_collection.payment_sessions.status",
  "payment_collection.payment_sessions.created_at",
  "payment_collection.payments.provider_id",
  "payment_collection.payments.captures.amount",
  "payment_collection.payments.refunds.amount",
  "payment_collection.payments.refunds.status",
];

async function readCart(scope: MedusaContainer, id: string, more: string[] = []) {
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart",
    fields: [...ACCESS_FIELDS, ...more],
    filters: { id },
  });
  return data[0] as unknown as CartRow | undefined;
}

const atGateway = (s: PaymentState) => IN_PROGRESS.has(s.status) && !OFFLINE.has(s.provider_id);

/** Payments at a gateway that are open or taken. */
const gatewayPayments = (cart: CartRow) =>
  (cart.payment_collection?.payment_sessions ?? []).filter(
    (s): s is Session => !!s && atGateway(s),
  );

/** In paisa: sums of taka with decimals are not exact. */
const sum = (rows: ({ amount: BigNumberInput } | null)[] | null | undefined) =>
  (rows ?? []).reduce(
    (total, r) => total + (r ? Math.round(new BigNumber(r.amount).numeric * 100) : 0),
    0,
  );

/**
 * The shop holds money of an earlier payment for this cart, and the paid session is gone (while it
 * is there, completing the cart still makes the order). For a cart without an order: the caller
 * looks at that, because `completed_at` alone does not say it (`hasOrder`). A refund that is still
 * on its way does not count. Read from Medusa's own rows, so it holds without an entry for staff
 * (`refundOpen`) as well.
 */
export function moneyHeld(cart: Pick<CartRow, "payment_collection">): boolean {
  const { payment_sessions, payments } = cart.payment_collection ?? {};
  if (payment_sessions?.some((s) => s && atGateway(s) && TAKEN.has(s.status))) return false;
  return (payments ?? []).some(
    (p) =>
      !!p &&
      !OFFLINE.has(p.provider_id) &&
      sum(p.captures) > sum(p.refunds?.filter((r) => r?.status !== "pending")),
  );
}

/**
 * `refundOpen` for a cart that was read: most carts never had a payment, and then no entry can hold
 * them, so adding to a cart does not search the activity log.
 */
const staffDecide = async ({ id, payment_collection: paid }: CartRow) =>
  !!(paid?.payment_sessions?.length || paid?.payments?.length) && refundOpen(id);

/** `moneyHeld` for a cart by its id. */
export const holdsMoney = async (scope: MedusaContainer, id: string) => {
  const cart = await readCart(scope, id);
  return !!cart && moneyHeld(cart);
};

/** `taken`: the money is there. `recent`: started within RETURN_MS, somebody may be paying. */
export function paymentsHeld(sessions: PaymentState[], now = Date.now()) {
  const payments = sessions.filter(atGateway);
  return {
    taken: payments.some((s) => TAKEN.has(s.status)),
    recent: payments.some((s) => now - new Date(s.created_at).getTime() < RETURN_MS),
  };
}

/** `own`: also a guest's cart. `paid`, `gone`: an order was placed from it (`paid` at a gateway). */
export type CartAccess = "own" | "other" | "paying" | "paid" | "gone";

/**
 * What `actor` (the signed-in customer's id, or undefined) may do; `mayComplete` and `showOrder`
 * see above.
 */
export function cartAccess(
  cart: CartRow,
  actor: string | undefined,
  now = Date.now(),
): { access: CartAccess; mayComplete: boolean; showOrder: boolean } {
  if (!cart.customer?.has_account || cart.customer.id === actor) {
    return { access: "own", mayComplete: true, showOrder: true };
  }
  const payments = gatewayPayments(cart);
  const { recent, taken } = paymentsHeld(payments, now);
  const showOrder = !actor && recent;
  if (cart.completed_at) {
    const access = showOrder ? "paying" : taken ? "paid" : "gone";
    return { access, mayComplete: showOrder, showOrder };
  }
  const held = recent || taken || moneyHeld(cart);
  return { access: held ? "paying" : "other", mayComplete: payments.length > 0, showOrder };
}

/** A guest's cart that became an order more than `CONFIRMATION_HOURS` ago. */
export const isOldGuestOrder = (cart: CartRow, now = Date.now()) =>
  !!cart.completed_at &&
  !cart.customer?.has_account &&
  now - new Date(cart.completed_at).getTime() >= CONFIRMATION_HOURS * 3_600_000;

/** Did a shopper start an online payment for this cart? A failed one may still be paid later. */
const startedOnline = (cart: CartRow) =>
  (cart.payment_collection?.payment_sessions ?? []).some((s) => s && !OFFLINE.has(s.provider_id));

/**
 * A cart can be marked completed without an order: Medusa marks it before it asks the gateway. The
 * order is linked to the cart and to the cart's payment collection, one after the other: either
 * link is enough, because the server can stop in between (`finishPaidOrder` looks at both too).
 */
export async function hasOrder(scope: MedusaContainer, cartId: string) {
  const pg = scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
    raw(sql: string, bindings: string[]): Promise<{ rows: unknown[] }>;
  };
  const { rows } = await pg.raw(
    `select 1 from "order" o
      where o.deleted_at is null and o.id in (
        select order_id from order_cart where cart_id = ? and deleted_at is null
        union
        select opc.order_id from order_payment_collection opc
          join cart_payment_collection cpc on cpc.payment_collection_id = opc.payment_collection_id
         where cpc.cart_id = ? and cpc.deleted_at is null and opc.deleted_at is null)
      limit 1`,
    [cartId, cartId],
  );
  return rows.length > 0;
}

/** Core answers a payment that is not authorized with the whole cart: keep the error. */
const withoutCart = (body: unknown) =>
  (body as { type?: unknown } | null)?.type === "cart" ? { ...(body as object), cart: null } : body;

/** What the storefront needs of such a cart: it is done, and how it was paid. */
const orderedCart = (cart: CartRow) => ({
  id: cart.id,
  completed_at: cart.completed_at,
  items: [],
  payment_collection: {
    payment_sessions: (cart.payment_collection?.payment_sessions ?? []).flatMap((s) =>
      s ? [{ provider_id: s.provider_id, status: s.status }] : [],
    ),
  },
});

/**
 * Routes with rules of their own, marked by their own matchers in middlewares.ts. `renew` and
 * `complete`: also for another shopper. `cancel`, and `ask` (a delivery price is only worked out):
 * also while a payment is open.
 */
type CartRoute = "read" | "renew" | "complete" | "customer" | "cancel" | "ask";
const marked = new WeakMap<object, CartRoute>();
const mark =
  (route: CartRoute, method = "POST") =>
  (req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) => {
    if (req.method === method) marked.set(req, route);
    next();
  };
export const markCartRead = mark("read", "GET");
export const markCartRenew = mark("renew");
export const markCartComplete = mark("complete");
export const markCartCancelPayment = mark("cancel");
export const markCartQuestion = mark("ask");
export const markCartCustomer = mark("customer");

const actorOf = (req: MedusaRequest) =>
  (req as AuthenticatedMedusaRequest).auth_context?.actor_id || undefined;

const notFound = (id: string) => ({ type: "not_found", message: `Cart with id: ${id} not found` });

const REFUSED = {
  other: { code: "cart_not_yours", message: CART_NOT_YOURS },
  paying: { code: "cart_paying", message: CART_PAYING },
  paid: { code: "cart_paid", message: CART_PAID },
  open: { code: "cart_payment_open", message: CART_PAYMENT_OPEN },
  ordered: { code: "cart_ordered", message: CART_ORDERED },
};

export function refuseCart(
  res: MedusaResponse,
  id: string,
  access: Exclude<CartAccess, "own"> | "open" | "ordered" | "busy",
) {
  if (access === "gone") return void res.status(404).json(notFound(id));
  // Worded as Medusa does when it completes a cart twice: the storefront knows it.
  if (access === "busy") {
    return void res.status(409).json({ type: "conflict", code: "cart_busy", message: CART_BUSY });
  }
  res.status(409).json({ type: "not_allowed", ...REFUSED[access] });
}

/** How long a request waits for its turn, and a cancel then for the cart's own lock. */
const TURN_WAIT_S = 20;
/** Starting a payment asks the gateway twice at most (`GATEWAY_TIMEOUT_MS` each). */
const MAX_TURN_MS = 90_000;

/** The lock of `inTurn`, for who takes several carts at once. */
export const turnKey = (cartId: string) => `cart-payment:${cartId}`;
/**
 * One at a time per cart. Not the cart's own lock (its id): Medusa's cart workflows take that one
 * themselves and would wait for this request. Whoever needs both takes this one first.
 */
export const inTurn = <T>(scope: MedusaContainer, cartId: string, work: () => Promise<T>) =>
  scope.resolve(Modules.LOCKING).execute(turnKey(cartId), work, { timeout: TURN_WAIT_S });

/** The cart whose turn a request holds: it is looked at again then, and by the next guard. */
const turnOf = new WeakMap<object, string>();

/**
 * Store middleware: `cartIdOf` finds the cart a request is about; none, or unknown: core answers.
 * `pays`: the request starts a payment.
 */
const guard = (cartIdOf: (req: MedusaRequest) => unknown, pays = false) =>
  async function check(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
    let entered = false;
    try {
      const id = await cartIdOf(req);
      const cart = typeof id === "string" && id ? await readCart(req.scope, id) : undefined;
      const takeTurn = (cartId: string) =>
        inTurn(req.scope, cartId, async () => {
          entered = true;
          turnOf.set(req, cartId);
          await untilAnswered(res, MAX_TURN_MS, () => void check(req, res, next));
        });
      if (!cart) {
        // Its customer was erased, maybe while this waited: core would open a payment all the same.
        if (!pays || typeof id !== "string" || !id) return next();
        if (turnOf.get(req) === id) return refuseCart(res, id, "gone");
        return await takeTurn(id);
      }
      const { access, mayComplete, showOrder } = cartAccess(cart, actorOf(req));
      const route = marked.get(req);
      const old = isOldGuestOrder(cart);
      if (old && route === "read") return void res.json({ cart: orderedCart(cart) });
      // No order after all, and it may be paid: completing it asks the gateway.
      if (
        old &&
        route === "complete" &&
        startedOnline(cart) &&
        !(await hasOrder(req.scope, cart.id))
      ) {
        const json = res.json.bind(res);
        res.json = (body: unknown) => json(withoutCart(body));
        return next();
      }
      // A completed cart never changes its customer.
      const transfer = route === "customer" && !!cart.completed_at && access === "own";
      if ((old && route !== "renew") || transfer) {
        const placed = { type: "not_allowed", code: "order_placed", message: ORDER_PLACED };
        return void res.status(409).json(placed);
      }
      if (access === "own") {
        const asks = req.method === "GET" || req.method === "HEAD";
        const completes = route === "complete";
        const changes = !asks && (!route || route === "customer");
        const myTurn = turnOf.get(req) === cart.id;
        if (!completes && !changes) return next();
        if (cart.completed_at && !pays) return next();
        // Already open when it arrives: the shopper is back from the gateway, and completing asks
        // it. A payment that opened while an order waited for its turn is another matter.
        if (gatewayPayments(cart).length) {
          if (completes && !myTurn) return next();
          // Completed, and paid online: the return page shows the order, also when it is still
          // being made.
          return refuseCart(res, cart.id, cart.completed_at ? "paying" : "open");
        }
        // Core would open a payment for an ordered cart. Not read from `completed_at`: either can
        // be there without the other after the server stopped.
        if (pays && myTurn && (await hasOrder(req.scope, cart.id))) {
          return refuseCart(res, cart.id, "ordered");
        }
        // Orders and payments have their own check, after they looked at what the gateway says
        // (hooks/payment-matches-shipping.ts, `refundOpenGuard` in api/middlewares.ts).
        // A change would take the payment off the cart, and with it what holds the cart for staff
        // (`refundOpen`, issue 2267).
        if (!completes && !pays && (moneyHeld(cart) || (await staffDecide(cart)))) {
          return refuseCart(res, cart.id, "paying");
        }
        if (myTurn) return next();
        return await takeTurn(cart.id);
      }
      if (route === "renew") return next();
      if (route === "complete" && mayComplete) {
        const json = res.json.bind(res);
        res.json = (body: unknown) => {
          const b = body as { type?: unknown } | null;
          if (b?.type === "order") {
            // `guest_return`: the storefront keeps this confirmation for a short time only.
            if (showOrder) return json({ ...b, guest_return: true });
            res.status(409);
            return json({ type: "not_allowed", ...REFUSED.paid });
          }
          return json(withoutCart(body));
        };
        return next();
      }
      refuseCart(res, cart.id, access);
    } catch (err) {
      // Once it had its turn, the request is answered by the handlers behind.
      if (!entered) next(err);
    }
  };

/** /store/carts/:id and everything under it. */
export const cartOwnerGuard = guard((req) => req.params.id);

/**
 * Routes that name the cart as `cart_id`: in the body of a POST, else in the query. Only the one the
 * route itself reads, so naming an own cart in the other place does not help.
 */
export const cartIdOwnerGuard = guard((req) => {
  const from = (req.method === "POST" ? req.body : req.query) as { cart_id?: unknown } | undefined;
  return from?.cart_id;
});

/** The cart a payment collection belongs to, also when that cart is deleted. */
async function cartOfCollection(scope: MedusaContainer, id: string) {
  const { data } = await scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart_payment_collection",
    fields: ["cart_id"],
    filters: { payment_collection_id: id },
  });
  return (data[0] as { cart_id?: string } | undefined)?.cart_id;
}

/** /store/payment-collections/:id/*: the cart the collection belongs to. */
export const collectionOwnerGuard = guard(
  (req) => cartOfCollection(req.scope, req.params.id!),
  true,
);

/** `moneyHeld` for the cart of a payment collection. */
export const collectionHoldsMoney = async (scope: MedusaContainer, id: string) => {
  const cartId = await cartOfCollection(scope, id);
  return !!cartId && holdsMoney(scope, cartId);
};

export type RenewedCart = {
  cart_id: string;
  /** Old line id → the line it became, so a page opened before can still change its lines. */
  lines: Record<string, string>;
  /** Lines that could not be sold now (sold out, no longer sold, call for price). */
  skipped: number;
  /** The products cost something else in the new cart (coupon, customer prices, new prices). */
  total_changed: boolean;
};

// Two requests of one page at the same moment must get the same new cart. After a renewal the
// browser holds the new id, so this only has to outlive requests already on their way. In memory:
// with several server processes the worst case is one unused cart, never a wrong one.
const RECENT_MS = 60_000;
const RECENT_MAX = 1_000;
const recent = new Map<string, { at: number; renewed: RenewedCart }>();

/**
 * A copy of this cart was just made (issue 2156). An order request sent before that, which reaches
 * the cart only now, must not become a second order. Not for good: it is still its customer's cart.
 */
export const justCopied = (id: string, now = Date.now()) =>
  [...recent].some(([key, { at }]) => key.startsWith(`${id}|`) && at > now - RECENT_MS);

/** What the workflow engine tells about a cart's completion. */
type Completed = {
  transaction: { hasFinished(): boolean };
  errors?: { action?: string; handlerType?: string; error?: Failure }[];
};
type Failure = { message?: string; name?: string; type?: string; code?: string };

/** What went wrong, for the log. Never the message: a database error can hold customer data. */
const kindOf = (e?: Failure) => e?.type ?? e?.code ?? e?.name ?? "unknown";

/** Medusa's answer when the gateway was asked and has not said "paid". */
const NOT_AUTHORIZED = /not authorized with the provider/i;

/**
 * Asks the gateway about a payment nobody finished, by completing the cart, as the shopper's
 * return and the gateway's own notification do: paid, the cart becomes its customer's order.
 * `unplaced`: paid, but the order cannot be placed. Then, and when it is not known in time, the
 * reference is logged for staff.
 * The work goes on after the time limit, so a slow "paid" still becomes the order; until then the
 * cart must not be read again, because Medusa marks it completed before it asks the gateway.
 * `busy`: another request is completing this cart right now.
 */
async function settlePayment(
  scope: MedusaContainer,
  cart: CartRow,
): Promise<"done" | "late" | "busy" | "unplaced"> {
  const refs = gatewayPayments(cart).map((s) => s.id);
  let failed: string[] = [];
  const run = await inTime<{ result: Completed | null }>(
    scope
      .resolve(Modules.WORKFLOW_ENGINE)
      .run(completeCartWorkflowId, { input: { id: cart.id }, throwOnError: false })
      .then(
        (result: Completed) => ({ result }),
        (err: Failure) => {
          failed = [`not started (${kindOf(err)})`];
          return { result: null };
        },
      ),
    SETTLE_MS,
  );
  let sessions: (Session | null)[] = [];
  let asked = false;
  const result = run?.result;
  if (result) {
    if (!result.transaction.hasFinished()) return "busy";
    if (!result.errors?.length) return "done";
    asked = NOT_AUTHORIZED.test(String(result.errors[0]?.error?.message));
    const undo = result.errors.filter((e) => e.handlerType === "compensate");
    // "Not paid" with everything undone is the normal case and needs no line.
    if (!asked || undo.length) {
      failed = result.errors.map(
        (e) => `${undo.includes(e) ? "undo of " : ""}${e.action} (${kindOf(e.error)})`,
      );
    }
    const after = await readCart(scope, cart.id, ["payment_collection.payment_sessions.data"]);
    sessions = after?.payment_collection?.payment_sessions ?? [];
  }
  // Lost while the order was made: nothing is wrong with it, and the shopper's next try places it.
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  stopIfRedisLost(() =>
    logger.warn(
      `[payments] not settled, Redis was lost, checked again on the next try, reference ` +
        refs.map(sessionRef).join(", "),
    ),
  );
  if (failed.length) {
    logger.warn(
      `[payments] old cart not placed as an order, reference ${refs.map(sessionRef).join(", ")}, ` +
        `failed: ${failed.join(", ")}`,
    );
  }
  let unplaced = false;
  for (const id of refs) {
    const session = sessions.find((s) => s?.id === id);
    // Refused for another reason, usually before the gateway was asked: it is asked here.
    const said = !session
      ? "unknown"
      : asked
        ? session.data?.no_answer
          ? "unknown"
          : "not_paid"
        : await askGateway(scope, session, SETTLE_MS);
    if (said === "paid") {
      unplaced = true;
      logger.error(
        `[payments] PAID, BUT THE ORDER COULD NOT BE PLACED, reference ${sessionRef(id)}: ` +
          `call the customer, then place the order or send the money back`,
      );
    } else if (said === "unknown") {
      logger.error(
        `[payments] cart renewed while a payment could not be checked, reference ` +
          `${sessionRef(id)}: check the merchant panel`,
      );
    }
  }
  return unplaced ? "unplaced" : run ? "done" : "late";
}

/**
 * A new cart for `actor` (or a guest) with the products of a cart that is not theirs. Copied:
 * products, quantities, which lines make up a builder package, and which come from an accepted
 * quotation (no discount comes on those, issue 2054). Worked out again by Medusa:
 * prices (for this shopper), automatic promotions, taxes, stock. Left behind: the customer, email,
 * addresses, notes, any other line metadata, the coupon (a code may be personal), the delivery or
 * pickup choice (it goes with the address), the payment and its fee line. The old cart is not
 * changed. A cart that is the shopper's own, or a guest's, is returned as it is.
 *
 * It is read and copied under the lock a checkout holds (issue 2156): an order that is being placed
 * from it is there afterwards, and then there is no copy. `busy`: the checkout did not end in time.
 * `settlePayment` completes the cart, which takes that lock, so it runs without it.
 */
export async function renewCart(
  scope: MedusaContainer,
  id: string,
  actor: string | undefined,
): Promise<RenewedCart | Exclude<CartAccess, "own" | "other"> | "busy"> {
  return scope.resolve(Modules.LOCKING).execute(
    `cart-renew:${id}`,
    async () => {
      const read = () =>
        readCart(scope, id, [
          "region_id",
          "sales_channel_id",
          "item_total",
          "items.id",
          "items.variant_id",
          "items.quantity",
          "items.metadata",
          "items.is_discountable",
          "items.total",
        ]);
      const key = `${id}|${actor ?? ""}`;
      const hit = recent.get(key);
      if (hit && hit.at > Date.now() - RECENT_MS) return hit.renewed;
      const copy = async (cart: CartRow) => {
        const renewed = await copyLines(scope, cart, actor);
        if (recent.size >= RECENT_MAX) recent.clear();
        recent.set(key, { at: Date.now(), renewed });
        return renewed;
      };

      // A cart that is not copied needs no lock.
      const seen = await read();
      if (!seen) return "gone";
      const { access } = cartAccess(seen, actor);
      if (access === "own") {
        return { cart_id: id, lines: {}, skipped: 0, total_changed: false };
      }
      if (access !== "other") return access;

      /** `next` with the cart as it is once no checkout runs, or why there is no copy. */
      const settledCart = <T>(next: (cart: CartRow) => Promise<T>) =>
        whenFree(scope, id, async () => {
          const cart = await read();
          const now = cart ? cartAccess(cart, actor).access : "gone";
          if (now === "other") return next(cart!);
          return now === "own" ? "gone" : now;
        });

      const first = await settledCart(async (cart) =>
        gatewayPayments(cart).length ? { ask: cart } : copy(cart),
      );
      if (typeof first === "string" || !("ask" in first)) return first;

      const settled = await settlePayment(scope, first.ask);
      if (settled === "busy" || settled === "unplaced") return "paying";
      // Our own question to the gateway still holds the cart, and it must not be read (see there).
      if (settled === "late") return copy(first.ask);
      return settledCart(copy);
    },
    // Longer than both waits, SETTLE_MS and the copy: the second of two calls waits for the first
    // one's answer.
    { timeout: 30 },
  );
}

/** Runs `work` while no checkout holds the cart; "busy" when one does not let go in time. */
async function whenFree<T>(
  scope: MedusaContainer,
  cartId: string,
  work: () => Promise<T>,
): Promise<T | "busy"> {
  let free = false;
  try {
    return await scope.resolve(Modules.LOCKING).execute(
      cartId,
      () => {
        free = true;
        return work();
      },
      { timeout: CHECKOUT_WAIT_S },
    );
  } catch (err) {
    // Each lock provider has its own error for this; only the words are the same.
    if (!free && /timed-out acquiring lock/i.test((err as Error).message)) return "busy";
    throw err;
  }
}

async function copyLines(
  scope: MedusaContainer,
  old: CartRow,
  actor: string | undefined,
): Promise<RenewedCart> {
  const lines = (old.items ?? []).filter((l) => l.variant_id && !paymentFeeOf(l));
  const item = (l: Line) => {
    const pkg = packageOf(l);
    const attempt = quotationOf(l);
    const quoted = attempt ? quotationLine(attempt) : undefined;
    return {
      variant_id: l.variant_id!,
      quantity: new BigNumber(l.quantity).numeric,
      ...quoted,
      ...((pkg || quoted) && { metadata: { ...quoted?.metadata, ...(pkg && { package: pkg }) } }),
    };
  };
  const create = async (items: ReturnType<typeof item>[]) =>
    (
      await createCartWorkflow(scope).run({
        input: {
          region_id: old.region_id!,
          sales_channel_id: old.sales_channel_id!,
          ...(actor && { customer_id: actor }),
          items,
        },
      })
    ).result.id;

  let skipped = 0;
  let cartId: string;
  try {
    cartId = await create(lines.map(item));
  } catch (err) {
    stopIfRedisLost();
    // One product that cannot be sold now must not cost the shopper the others. A package is
    // all or nothing: without one of its parts it is not a working system.
    if (!(err instanceof MedusaError) && !(err as { type?: unknown } | null)?.type) throw err;
    cartId = await create([]);
    const groups = new Map<string, Line[]>();
    for (const l of lines) {
      const group = packageOf(l)?.id ?? l.id;
      groups.set(group, [...(groups.get(group) ?? []), l]);
    }
    for (const group of groups.values()) {
      try {
        await addToCartWorkflow(scope).run({
          input: { cart_id: cartId, items: group.map(item) },
        });
      } catch {
        stopIfRedisLost();
        skipped += group.length;
      }
    }
  }

  const made = await scope
    .resolve<ICartModuleService>(Modules.CART)
    .listLineItems(
      { cart_id: cartId },
      { select: ["id", "variant_id", "metadata", "is_discountable"] },
    );
  const sameLine = (l: Line, m: { variant_id?: string | null; metadata?: unknown }) => {
    const [a, b] = [packageOf(l), packageOf(m as Line)];
    return (
      l.variant_id === m.variant_id &&
      a?.id === b?.id &&
      a?.role === b?.role &&
      quotationOf(l) === quotationOf(m as Line)
    );
  };
  const free = new Set(made);
  const map: Record<string, string> = {};
  for (const l of lines) {
    const m = [...free].find((x) => sameLine(l, x)) ?? made.find((x) => sameLine(l, x));
    if (!m) continue;
    free.delete(m);
    map[l.id] = m.id;
  }
  const fresh = await readCart(scope, cartId, ["item_total", "items.metadata", "items.total"]);
  return {
    cart_id: cartId,
    lines: map,
    skipped,
    total_changed: itemsTotalWithoutFee(old) !== itemsTotalWithoutFee(fresh!),
  };
}

/**
 * What the shopper's "Cancel payment" came to.
 * - `cancelled`: nothing is open any more and the cart can be changed (also when nothing was).
 * - `cancelled_paid`: the same, but the shop received money for that payment: another amount, or at
 *   that very moment. No order can use it; staff have the entry (`tellRefundNeeded`).
 * - `paid`: the money was taken. Nothing was changed; completing the cart places or returns the
 *   order.
 * - `ordered`: the cart became an order with another payment method meanwhile (another tab).
 * - `unknown`: the gateway did not say. Nothing was changed; the activity log keeps the reference.
 */
export type CancelledPayment = "cancelled" | "cancelled_paid" | "paid" | "ordered" | "unknown";

/** Activity log: the shopper came back to their open payment, and the gateway did not say. */
const UNANSWERED = "payment.unanswered";

/**
 * For staff: how to find an open payment at the gateway. The cart's id leads them to the customer;
 * no name, phone or email goes into the activity log.
 */
async function notePayment(
  scope: MedusaContainer,
  cartId: string,
  session: Session,
  action: string,
) {
  const gateway = GATEWAYS.find((g) => g.provider_id === session.provider_id)!.slug;
  const data = session.data ?? {};
  await recordAudit(scope, {
    actor: { user_id: null, role: null },
    action,
    entity_type: "payment",
    entity_id: session.id,
    after: {
      gateway,
      reference: panelReference(gateway, data),
      amount: data.amount,
      cart_id: cartId,
    },
    source: "system",
  });
}

/**
 * The shopper may start a new cart now, and then nobody comes back to this payment. Once, however
 * often they try again.
 */
async function noteUnanswered(scope: MedusaContainer, cartId: string, session: Session) {
  const [noted] = await scope
    .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
    .listAuditEntries({ entity_id: session.id, action: UNANSWERED }, { take: 1 });
  if (!noted) await notePayment(scope, cartId, session, UNANSWERED);
}

/**
 * The status of an open payment, or null when nobody can say. A bKash payment that is not paid but
 * may have been sent to be confirmed (issue 1820) can still be paid at any moment: not known.
 */
async function openStatus(scope: MedusaContainer, session: Session) {
  const status = await gatewayStatus(scope, session, SETTLE_MS);
  const bkash = GATEWAYS.find((g) => g.slug === "bkash")!.provider_id;
  return status === "pending" &&
    session.provider_id === bkash &&
    (await executeMayBeSent(session.id))
    ? null
    : status;
}

/**
 * What the gateway says about the payment that is open for a cart.
 * - `open`: not paid; the shopper can still pay it.
 * - `settled`: paid, refused, paid with another amount, or no longer open: nothing to pay here.
 *   Completing the cart says which.
 * - `held`: nothing is open, but staff have yet to decide about money that came for this cart: no
 *   other payment starts (`refundOpen`).
 * - `unknown`: the gateway did not say. The activity log keeps the reference.
 */
export type OpenPaymentState = "open" | "settled" | "held" | "unknown";

/** Only a question: nothing is confirmed, placed or closed (issue 1887). */
export async function openPaymentState(
  scope: MedusaContainer,
  id: string,
): Promise<OpenPaymentState> {
  const cart = await readCart(scope, id, ["payment_collection.payment_sessions.data"]);
  const sessions = cart && !cart.completed_at ? gatewayPayments(cart) : [];
  if (cart && !cart.completed_at && !sessions.length && (await refundOpen(id))) return "held";
  if (!sessions.length || sessions.some((s) => TAKEN.has(s.status)) || moneyHeld(cart!)) {
    return "settled";
  }
  for (const session of sessions) {
    const status = await openStatus(scope, session);
    if (!status) {
      await noteUnanswered(scope, id, session);
      return "unknown";
    }
    if (status !== "pending") {
      if (TAKEN.has(status)) await tellIfPaidAndShort(scope, cart!.payment_collection!.id!);
      return "settled";
    }
  }
  // The shop still holds the money of an earlier payment for this cart: no second one.
  if (await refundOpen(id)) return "settled";
  return "open";
}

/**
 * Gives a cart with an open payment back to its shopper (issue 1887). The gateway is only asked, so
 * a bKash payment that was approved but not confirmed takes no money: only completing the cart
 * confirms it, and that needs the session deleted here. It holds the lock under which Medusa places
 * orders, so of a cancel and a return at the same moment one wins and the other sees the result.
 * It takes its turn first: a payment starting at the same moment is cancelled whole or not yet there.
 */
export async function cancelOpenPayment(
  scope: MedusaContainer,
  id: string,
): Promise<CancelledPayment> {
  let taken: string | undefined;
  const locked = (work: () => Promise<CancelledPayment>) =>
    inTurn(scope, id, () =>
      scope.resolve(Modules.LOCKING).execute(id, work, { timeout: TURN_WAIT_S }),
    );
  const result = await locked(async () => {
    const cart = await readCart(scope, id, ["payment_collection.payment_sessions.data"]);
    const open = cart ? gatewayPayments(cart) : [];
    if (open.some((s) => TAKEN.has(s.status))) return "paid";
    if (cart?.completed_at) return "ordered";
    if (cart && moneyHeld(cart)) return "paid";
    const over: string[] = [];
    for (const session of open) {
      const status = await openStatus(scope, session);
      if (!status) {
        await noteUnanswered(scope, id, session);
        return "unknown";
      }
      if (TAKEN.has(status)) {
        taken = cart!.payment_collection!.id;
        return "paid";
      }
      if (status !== "pending") over.push(session.id);
    }
    // The shop still holds money for this cart. Not counted: the entry of a payment that is over
    // now, which is told below (another amount). Also when nothing is open: closing takes the fee
    // off, and with it a payment that staff have yet to decide about (issue 2267).
    const ids = open.map((s) => s.id);
    if (await refundOpen(id, over)) return "paid";
    stopIfRedisLost();
    // Written first: afterwards the shop has nothing left of these payments.
    for (const session of open) {
      await notePayment(scope, id, session, "payment.cancelled_by_shopper");
    }
    await closePayments(scope, id, open);
    const received = await scope
      .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
      .listAuditEntries({ entity_id: ids, action: "payment.refund_needed" }, { take: 1 });
    return received.length ? "cancelled_paid" : "cancelled";
  });
  // Without the lock: it asks the gateway again, and the order may be on its way.
  if (taken) await tellIfPaidAndShort(scope, taken);
  return result;
}

/** Takes open payments off a cart. The caller holds the cart's lock. */
async function closePayments(scope: MedusaContainer, cartId: string, sessions: Session[]) {
  const payments = scope.resolve(Modules.PAYMENT);
  for (const { id } of sessions) {
    // Asks the gateway once more, and tells staff if the money arrived just now.
    await payments.deletePaymentSession(id);
  }
  // The fee of that payment method (issue 494) is not on the cart without its payment, nor in what
  // the next payment asks for.
  if (await removePaymentFee(scope, cartId)) {
    await refreshPaymentCollectionInCartLock(scope).run({ input: { cart_id: cartId } });
  }
}

/**
 * Takes one payment off its cart, so that it can never become an order. Throws when it could not: do
 * it again then, which also removes the fee that a first try left behind. On a cart that has its
 * order only the payment goes. A failed one goes too: it may be one that staff decided about, and
 * the shop must not go on saying that it checks it (`needs_check`, issue 2267). The caller holds the
 * cart's lock.
 */
export async function takeOffCart(scope: MedusaContainer, cartId: string, sessionId: string) {
  const cart = await readCart(scope, cartId);
  if (!cart) return;
  const held = gatewayPayments(cart);
  const done = held.filter((s) => s.id === sessionId);
  if (await hasOrder(scope, cartId)) {
    if (done.length) await scope.resolve(Modules.PAYMENT).deletePaymentSession(sessionId);
  } else if (done.length || !held.length) {
    const failed = (cart.payment_collection?.payment_sessions ?? []).filter(
      (s): s is Session => s?.id === sessionId && s.status === "error",
    );
    await closePayments(scope, cartId, [...done, ...failed]);
  }
}

/**
 * Staff have dealt with money that no order used: they settled its `payment.refund_needed` entry,
 * or recorded the whole refund of a saved payment. That payment no longer holds its cart, so the
 * shopper can order again (issue 1795). The shopper's own cancel could never do this: the gateway
 * goes on saying "paid". Only the payment's place on the cart goes: Medusa's payment, its refunds
 * and the staff history stay. The caller still holds the cart's lock from before the staff action,
 * so no answer of the gateway comes in between. Never throws: what staff did is saved already.
 */
export async function freeCartOf(scope: MedusaContainer, cartId: string, sessionId: string) {
  try {
    if (!(await hasOrder(scope, cartId))) await takeOffCart(scope, cartId, sessionId);
  } catch (err) {
    // Not the message: a database error can hold customer data.
    scope
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(
        `[payments] ${sessionId} is dealt with, but its cart is not free: ${(err as Error).name}`,
      );
  }
}
