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
import { packageOf } from "./builder/cart-package";
import { itemsTotalWithoutFee } from "./payment-rule";
import { askGateway, gatewayStatus, inTime } from "./payments/ask-gateway";
import { sessionRef } from "./payments/gateway-provider";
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
 * that is the only thing a guest has.
 *
 * The shopper's own cart, a guest's too, stays as it is while a payment for it is open at a gateway
 * or taken (issue 1887): a change would drop the payment, and money that arrives later would have
 * no order. Every change gets 409 `cart_payment_open`. Reading, completing and
 * `POST /store/carts/:id/cancel-payment` (`cancelOpenPayment`) go on.
 *
 * When an order cannot be saved after the money was taken, Medusa undoes it and puts a new, unpaid
 * session in the place of the paid one. The payment itself stays, so `moneyHeld` reads that: until
 * all of it is refunded, nothing starts, changes or completes the cart, and nobody is shown a way to
 * pay (409 `cart_payment_held`). Staff were told when Medusa undid the order
 * (`payment.refund_needed`).
 *
 * Starting a payment, changing the cart, cancelling and placing the order take turns (issue 1999,
 * `inTurn`), so two requests at once cannot open two payments, one for a total the cart no longer
 * has, or one for a cart that was just ordered with cash on delivery (409 `cart_ordered`).
 */

export const CART_NOT_YOURS = "This cart belongs to another customer.";
export const CART_PAYING = "A payment for this cart is in progress.";
export const CART_PAYMENT_OPEN = "An online payment for this cart is open.";
export const CART_ORDERED = "An order was already placed from this cart.";
export const CART_PAID = "The payment for this cart was received.";
export const CART_HELD = "The money for this cart was received and is being checked.";

/** How long after a payment was started somebody may still be paying it, or coming back from it. */
export const RETURN_MS = 60 * 60 * 1000;

/** How long a renewal waits for the gateway and the order: somebody is adding to a cart. */
const SETTLE_MS = 6_000;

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
  total?: BigNumberInput | null;
};
type CartRow = {
  id: string;
  completed_at?: string | Date | null;
  region_id?: string | null;
  sales_channel_id?: string | null;
  customer?: { id: string; has_account?: boolean } | null;
  payment_collection?: {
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

const sum = (rows: ({ amount: BigNumberInput } | null)[] | null | undefined) =>
  (rows ?? []).reduce((total, r) => total + (r ? new BigNumber(r.amount).numeric : 0), 0);

/**
 * The shop holds money of an earlier payment for a cart that has no order, and the paid session is
 * gone (while it is there, completing the cart still makes the order). A refund that is still on its
 * way does not count.
 */
export function moneyHeld(cart: CartRow): boolean {
  if (cart.completed_at || gatewayPayments(cart).some((s) => TAKEN.has(s.status))) return false;
  return (cart.payment_collection?.payments ?? []).some(
    (p) =>
      !!p &&
      !OFFLINE.has(p.provider_id) &&
      sum(p.captures) > sum(p.refunds?.filter((r) => r?.status !== "pending")),
  );
}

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
  const money = moneyHeld(cart);
  return {
    access: recent || taken || money ? "paying" : "other",
    mayComplete: payments.length > 0 || money,
    showOrder,
  };
}

/**
 * Routes with rules of their own, marked by their own matchers in middlewares.ts. `renew` and
 * `complete`: also for another shopper. `cancel`, and `ask` (a delivery price is only worked out):
 * also while a payment is open.
 */
type CartRoute = "renew" | "complete" | "cancel" | "ask";
const marked = new WeakMap<object, CartRoute>();
const mark =
  (route: CartRoute) => (req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) => {
    if (req.method === "POST") marked.set(req, route);
    next();
  };
export const markCartRenew = mark("renew");
export const markCartComplete = mark("complete");
export const markCartCancelPayment = mark("cancel");
export const markCartQuestion = mark("ask");

const actorOf = (req: MedusaRequest) =>
  (req as AuthenticatedMedusaRequest).auth_context?.actor_id || undefined;

const notFound = (id: string) => ({ type: "not_found", message: `Cart with id: ${id} not found` });

const REFUSED = {
  other: { code: "cart_not_yours", message: CART_NOT_YOURS },
  paying: { code: "cart_paying", message: CART_PAYING },
  paid: { code: "cart_paid", message: CART_PAID },
  open: { code: "cart_payment_open", message: CART_PAYMENT_OPEN },
  ordered: { code: "cart_ordered", message: CART_ORDERED },
  held: { code: "cart_payment_held", message: CART_HELD },
};

export function refuseCart(
  res: MedusaResponse,
  id: string,
  access: Exclude<CartAccess, "own"> | "open" | "ordered" | "held",
) {
  if (access === "gone") return void res.status(404).json(notFound(id));
  res.status(409).json({ type: "not_allowed", ...REFUSED[access] });
}

/** How long a request waits for its turn, and a cancel then for the cart's own lock. */
const TURN_WAIT_S = 20;
/** Starting a payment asks the gateway twice at most (`GATEWAY_TIMEOUT_MS` each). */
const MAX_TURN_MS = 90_000;

/**
 * One at a time per cart. Not the cart's own lock (its id): Medusa's cart workflows take that one
 * themselves and would wait for this request. Whoever needs both takes this one first.
 */
const inTurn = <T>(scope: MedusaContainer, cartId: string, work: () => Promise<T>) =>
  scope.resolve(Modules.LOCKING).execute(`cart-payment:${cartId}`, work, { timeout: TURN_WAIT_S });

/** The cart whose turn a request already holds: some paths match two of the guards. */
const turnOf = new WeakMap<object, string>();

/** What a guarded route does to the cart: `pay` starts a payment for it. */
type Deed = "change" | "pay" | "complete";

/** The cart may have changed while the request waited for its turn, so it is looked at again. */
async function goInTurn(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
  id: string,
  deed: Deed,
) {
  try {
    const cart = await readCart(req.scope, id);
    if (!cart) return next();
    const { access } = cartAccess(cart, actorOf(req));
    if (access !== "own") return refuseCart(res, id, access);
    // Core opens a payment for an ordered cart too. Everything else it answers itself.
    if (cart.completed_at && deed === "pay") return refuseCart(res, id, "ordered");
    if (moneyHeld(cart)) return refuseCart(res, id, "held");
    if (!cart.completed_at && gatewayPayments(cart).length) return refuseCart(res, id, "open");
  } catch (err) {
    return next(err);
  }
  next();
}

/** Store middleware: `cartIdOf` finds the cart a request is about; none, or unknown: core answers. */
const guard =
  (cartIdOf: (req: MedusaRequest) => unknown, changes: "change" | "pay" = "change") =>
  async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    let entered = false;
    try {
      const id = await cartIdOf(req);
      const cart = typeof id === "string" && id ? await readCart(req.scope, id) : undefined;
      if (!cart) return next();
      const { access, mayComplete, showOrder } = cartAccess(cart, actorOf(req));
      const route = marked.get(req);
      if (access === "own") {
        const reads = req.method === "GET" || req.method === "HEAD";
        const deed = route === "complete" ? route : !reads && !route && changes;
        if (!deed || turnOf.get(req) === cart.id) return next();
        if (cart.completed_at) return deed === "pay" ? refuseCart(res, cart.id, "ordered") : next();
        if (moneyHeld(cart)) return refuseCart(res, cart.id, "held");
        // Already open: the shopper is back from the gateway, and completing asks it. A payment
        // that opened while an order waited for its turn is another matter: `goInTurn` says so.
        if (gatewayPayments(cart).length) {
          return deed === "complete" ? next() : refuseCart(res, cart.id, "open");
        }
        return await inTurn(req.scope, cart.id, async () => {
          entered = true;
          turnOf.set(req, cart.id);
          await untilAnswered(res, MAX_TURN_MS, () => void goInTurn(req, res, next, cart.id, deed));
        });
      }
      if (route === "renew") return next();
      if (route === "complete" && mayComplete) {
        if (moneyHeld(cart)) return refuseCart(res, cart.id, "held");
        const json = res.json.bind(res);
        res.json = (body: unknown) => {
          const b = body as { type?: unknown } | null;
          if (b?.type === "order") {
            // `guest_return`: the storefront keeps this confirmation for a short time only.
            if (showOrder) return json({ ...b, guest_return: true });
            res.status(409);
            return json({ type: "not_allowed", ...REFUSED.paid });
          }
          // Core answers a payment that is not authorized with the whole cart: keep the error.
          return json(b?.type === "cart" ? { ...b, cart: null } : body);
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

/** /store/payment-collections/:id/*: the cart the collection belongs to. */
export const collectionOwnerGuard = guard(async (req) => {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment_collection",
    fields: ["cart.id"],
    filters: { id: req.params.id! },
  });
  return (data[0] as { cart?: { id?: string } | null } | undefined)?.cart?.id;
}, "pay");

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

/** What the workflow engine tells about a cart's completion. */
type Completed = {
  transaction: { hasFinished(): boolean };
  errors?: { error?: { message?: string } }[];
};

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
  const run = await inTime<{ result: Completed | null }>(
    scope
      .resolve(Modules.WORKFLOW_ENGINE)
      .run(completeCartWorkflowId, { input: { id: cart.id }, throwOnError: false })
      .then(
        (result: Completed) => ({ result }),
        () => ({ result: null }),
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
    const after = await readCart(scope, cart.id, ["payment_collection.payment_sessions.data"]);
    sessions = after?.payment_collection?.payment_sessions ?? [];
  }
  // Lost while the order was made: nothing is wrong with it, and the shopper's next try places it.
  stopIfRedisLost();
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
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
 * products, quantities, and which lines make up a builder package. Worked out again by Medusa:
 * prices (for this shopper), automatic promotions, taxes, stock. Left behind: the customer, email,
 * addresses, notes, any other line metadata, the coupon (a code may be personal), the delivery or
 * pickup choice (it goes with the address), the payment and its fee line. The old cart is not
 * changed. A cart that is the shopper's own, or a guest's, is returned as it is.
 */
export async function renewCart(
  scope: MedusaContainer,
  id: string,
  actor: string | undefined,
): Promise<RenewedCart | Exclude<CartAccess, "own" | "other">> {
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
          "items.total",
        ]);
      const key = `${id}|${actor ?? ""}`;
      const hit = recent.get(key);
      if (hit && hit.at > Date.now() - RECENT_MS) return hit.renewed;
      const old = await read();
      if (!old) return "gone";
      const { access } = cartAccess(old, actor);
      if (access === "own") {
        return { cart_id: id, lines: {}, skipped: 0, total_changed: false };
      }
      if (access !== "other") return access;

      if (gatewayPayments(old).length) {
        const settled = await settlePayment(scope, old);
        if (settled === "busy" || settled === "unplaced") return "paying";
        const now = settled === "done" ? await read() : old;
        const after = now ? cartAccess(now, actor).access : "gone";
        if (after !== "other") return after === "own" ? "gone" : after;
      }
      const renewed = await copyLines(scope, old, actor);
      if (recent.size >= RECENT_MAX) recent.clear();
      recent.set(key, { at: Date.now(), renewed });
      return renewed;
    },
    // Longer than SETTLE_MS and the copy: the second of two calls waits for the first one's answer.
    { timeout: 20 },
  );
}

async function copyLines(
  scope: MedusaContainer,
  old: CartRow,
  actor: string | undefined,
): Promise<RenewedCart> {
  const lines = (old.items ?? []).filter((l) => l.variant_id && !paymentFeeOf(l));
  const item = (l: Line) => {
    const pkg = packageOf(l);
    return {
      variant_id: l.variant_id!,
      quantity: new BigNumber(l.quantity).numeric,
      ...(pkg && { metadata: { package: pkg } }),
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
    .listLineItems({ cart_id: cartId }, { select: ["id", "variant_id", "metadata"] });
  const sameLine = (l: Line, m: { variant_id?: string | null; metadata?: unknown }) => {
    const [a, b] = [packageOf(l), packageOf(m as Line)];
    return l.variant_id === m.variant_id && a?.id === b?.id && a?.role === b?.role;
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
 * - `paid`: the money was taken. Nothing was changed; completing the cart places or returns the
 *   order.
 * - `ordered`: the cart became an order with another payment method meanwhile (another tab).
 * - `unknown`: the gateway did not say. Nothing was changed; the activity log keeps the reference.
 */
export type CancelledPayment = "cancelled" | "paid" | "ordered" | "unknown";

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
 * Staff sent this payment's money back and closed it with a note: a payment the shop could not
 * save has no refund row (lib/payments/staff-notes.ts).
 */
async function closedByStaff(scope: MedusaContainer, session: Session) {
  const [closed] = await scope
    .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
    .listAuditEntries(
      { entity_id: session.id, action: "payment.refund_needed_settled" },
      { take: 1 },
    );
  return !!closed;
}

/**
 * What the gateway says about the payment that is open for a cart.
 * - `open`: not paid; the shopper can still pay it.
 * - `settled`: paid, refused, paid with another amount, or no longer open: nothing to pay here.
 *   Completing the cart says which.
 * - `unknown`: the gateway did not say. The activity log keeps the reference.
 * - `held`: an earlier payment was taken and has no order (`moneyHeld`).
 * - `returned`: staff sent the money back; the shopper can cancel the payment and start again.
 */
export type OpenPaymentState = "open" | "settled" | "unknown" | "held" | "returned";

/** Only a question: nothing is confirmed, placed or closed (issue 1887). */
export async function openPaymentState(
  scope: MedusaContainer,
  id: string,
): Promise<OpenPaymentState> {
  const cart = await readCart(scope, id, ["payment_collection.payment_sessions.data"]);
  if (cart && moneyHeld(cart)) return "held";
  const sessions = cart && !cart.completed_at ? gatewayPayments(cart) : [];
  if (!sessions.length || sessions.some((s) => TAKEN.has(s.status))) return "settled";
  for (const session of sessions) {
    if (await closedByStaff(scope, session)) return "returned";
    const status = await gatewayStatus(scope, session, SETTLE_MS);
    if (!status) {
      await noteUnanswered(scope, id, session);
      return "unknown";
    }
    if (status !== "pending") return "settled";
  }
  return "open";
}

/**
 * Gives a cart with an open payment back to its shopper (issue 1887). The gateway is only asked, so
 * a bKash payment that was approved but not confirmed takes no money: only completing the cart
 * confirms it, and that needs the session deleted here. It holds the lock under which Medusa places
 * orders, so of a cancel and a return at the same moment one wins and the other sees the result.
 * It takes its turn first, so a payment starting at the same moment is cancelled whole or not yet
 * there.
 */
export const cancelOpenPayment = (scope: MedusaContainer, id: string): Promise<CancelledPayment> =>
  inTurn(scope, id, () => cancelInTurn(scope, id));

async function cancelInTurn(scope: MedusaContainer, id: string): Promise<CancelledPayment> {
  return scope.resolve(Modules.LOCKING).execute(
    id,
    async () => {
      const cart = await readCart(scope, id, ["payment_collection.payment_sessions.data"]);
      const open = cart ? gatewayPayments(cart) : [];
      if (open.some((s) => TAKEN.has(s.status)) || (cart && moneyHeld(cart))) return "paid";
      if (cart?.completed_at) return "ordered";
      for (const session of open) {
        // The gateway says "paid" for good, also when the money went back another way.
        if (await closedByStaff(scope, session)) continue;
        const said = await askGateway(scope, session, SETTLE_MS);
        if (said === "unknown") await noteUnanswered(scope, id, session);
        if (said !== "not_paid") return said;
      }
      stopIfRedisLost();
      const payments = scope.resolve(Modules.PAYMENT);
      for (const session of open) {
        // Written first: afterwards the shop has nothing left of this payment.
        await notePayment(scope, id, session, "payment.cancelled_by_shopper");
        // Asks the gateway once more, and tells staff if the money arrived just now.
        await payments.deletePaymentSession(session.id);
      }
      // The fee of that payment method (issue 494) is not on the cart without its payment, nor in
      // what the next payment asks for.
      if (await removePaymentFee(scope, id)) {
        await refreshPaymentCollectionInCartLock(scope).run({ input: { cart_id: id } });
      }
      return "cancelled";
    },
    { timeout: TURN_WAIT_S },
  );
}
