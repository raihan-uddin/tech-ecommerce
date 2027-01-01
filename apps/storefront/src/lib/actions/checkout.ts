"use server";

import { FetchError } from "@medusajs/js-sdk";
import { refresh } from "next/cache";
import { cookies, headers as requestHeaders } from "next/headers";
import { redirect, unstable_rethrow } from "next/navigation";
import { localePath } from "../../i18n/alternates.ts";
import { currentCustomer } from "../account.ts";
import { endSession } from "../auth-session.ts";
import { AUTH_COOKIE, backendClientHeaders } from "../backend-headers.ts";
import {
  CART_COOKIE,
  cartGone,
  cartId as cartInBrowser,
  cartRefusal,
  getCart,
  getShortLines,
  hasPayment,
} from "../cart.ts";
import { renewCart } from "../cart-session.ts";
import { toCartView } from "../cart-view.ts";
import {
  askOpenPayment,
  checkCartPrices,
  getPaymentMethods,
  listShippingChoices,
} from "../checkout-data.ts";
import {
  parseSeen,
  priceChanges,
  shownNow,
  type PriceChanges,
  type SeenPrices,
} from "../checkout-price.ts";
import {
  answerLost,
  deliveryCodeFor,
  gatewayPayment,
  gatewaySession,
  isGatewayPage,
  onlinePaymentCode,
  parseCheckout,
  PICKUP_OFF,
  toShippingAddress,
  type AnswerLost,
  type CheckoutErrors,
  type CheckoutInput,
} from "../checkout.ts";
import { ORDER_COOKIE, orderCookieValue, PAY_COOKIE } from "../order.ts";
import { serverEnv } from "../env.ts";
import { medusa } from "../medusa.ts";
import { routes } from "../routes.ts";
import { withReadLimit } from "../read-limit.ts";
import { isTryAgain } from "../try-again.ts";

// Place order (#209): save contact + address + locale on the cart, set the delivery method, open
// the payment session (the launch rule's method by default, #625), then complete. Medusa
// re-checks stock and the delivery/payment pair when completing, and completing twice returns
// the same order, so a double submit cannot create two orders.
//
// Online gateways (#512, #210; offered only once the client switches one on in admin): the
// session is opened, the shopper goes to the gateway's page, and the order is placed when they
// come back (confirmPayment) and the backend has checked the payment with the gateway itself.

export type PlaceOrderState =
  | { status: "idle" }
  /** `lost`: see `answerLost`, also below. */
  | { status: "invalid"; errors: CheckoutErrors; lost?: AnswerLost }
  /** No open cart (already ordered in another tab, or the cookie expired). */
  | { status: "empty" }
  /** `products`: the names of what there is too little of; empty when that is not known. */
  | { status: "stock"; products: string[] }
  /** Store pickup was switched off after this page was rendered (issue 1462). */
  | { status: "pickupOff"; lost?: AnswerLost }
  /** Home delivery to this district has no price in the admin. */
  | { status: "zoneOff"; district: string; lost?: AnswerLost }
  | { status: "error" }
  /** The backend cannot take orders for a moment: nothing was ordered, the cart is unchanged. */
  | { status: "tryAgain" }
  /** Prices are not what the page showed (issue 1814): nothing is placed until confirmed. */
  | {
      status: "price_changed";
      changes: PriceChanges;
      /** What the notice shows; `seen` of the next submit with the same choices. */
      shown: SeenPrices;
      /** The charge on the cart, promotions included, per option a notice has shown. */
      charges: Record<string, number>;
      /** What the shopper typed: without JavaScript the page is rendered anew. */
      values: CheckoutInput & { payment: string };
      lost?: AnswerLost;
    }
  /** Products no longer sold or without a price, by name. */
  | { status: "unavailable"; products: string[]; lost?: AnswerLost }
  /** The answer was lost, here or on the way to the browser: the order may have been placed. */
  | { status: "noAnswer" }
  /** The same, and the backend could not say either: the shopper calls before ordering again. */
  | { status: "unsure" }
  /** The backend says that the order was not finished (issue 1976). */
  | { status: "unfinished" }
  /** The payment provider could not start the payment: nothing was charged. */
  | { status: "gateway" }
  /** Too many online payments were started with a limited coupon: wait, or pay without it. */
  | { status: "couponWait" };

/** Medusa's "… does not have the required inventory" (add, update or complete). */
const STOCK = /inventory|stock/i;
const isStockError = (err: unknown) => err instanceof FetchError && STOCK.test(err.message);
/** Refused for stock: which products of the cart, by the rule of the cart page (issue 2106). */
async function outOfStock(): Promise<PlaceOrderState> {
  let products: string[] = [];
  try {
    const cart = await getCart();
    if (cart) {
      const short = new Set((await getShortLines(cart.id)).map((l) => l.id));
      products = toCartView(cart).items.flatMap((l) =>
        short.has(l.id) ? [[l.title, l.variantTitle].filter(Boolean).join(" · ")] : [],
      );
    }
  } catch (err) {
    console.error("place order: could not name what is out of stock", err);
  }
  return { status: "stock", products: [...new Set(products)] };
}
/**
 * A price (or product) changed after this order's own check: the backend's backstop when a payment
 * starts and when the order is placed (apps/backend/src/lib/cart-price.ts). Or somebody else took
 * the coupon's last use, or it ended, in that moment: Medusa then refuses the order.
 */
const PRICES =
  /prices in this cart have changed|products in this cart are not sold now|promotion usage exceeds|promotion .+ is not active/i;
/** The backend's 429 for that (`coupon_starts`; the SDK drops the code). */
const isCouponWait = (err: unknown) =>
  err instanceof FetchError &&
  err.status === 429 &&
  /payments were started with this coupon/i.test(err.message);
const isPriceRefusal = (err: unknown) => err instanceof FetchError && PRICES.test(err.message);

const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge,
});

/** The order a completed cart answered with, and the token that opens it for a guest. */
type Placed = {
  orderId: string;
  token: string | null;
  /** The customer's session ended while they were paying (the backend's `guest_return`). */
  guestReturn: boolean;
};

/** `order_token` from the backend's complete answer (security review L3), if any. */
const placed = (result: { order: { id: string } }): Placed => {
  const { order_token, guest_return } = result as { order_token?: unknown; guest_return?: unknown };
  return {
    orderId: result.order.id,
    token: typeof order_token === "string" ? order_token : null,
    guestReturn: guest_return === true,
  };
};

/** The cart is done: remember the order for the confirmation page and go there. */
async function finish(
  order: Placed,
  pickup: boolean,
  locale: "en" | "bn",
  /** The shopper cancelled this payment, but it had been taken: the confirmation page says so. */
  late = false,
): Promise<never> {
  const jar = await cookies();
  // Tied to the session only while there is one: a customer whose session ended at the gateway
  // still gets this confirmation, as a guest does. The dead session goes now, so that clearing it
  // later does not take this order with it.
  const account = await currentCustomer().then(Boolean, () => jar.has(AUTH_COOKIE));
  if (!account && jar.has(AUTH_COOKIE)) await endSession();
  jar.delete(CART_COOKIE);
  jar.delete(PAY_COOKIE);
  // The confirmation page reads the order from this cookie: no order id in the URL to guess.
  // The backend shows a guest's order only with its token, so it is kept here too.
  jar.set(
    ORDER_COOKIE,
    orderCookieValue(
      order.orderId,
      pickup,
      order.token,
      account ? "account" : order.guestReturn ? "returned" : null,
    ),
    // A customer's order without their session is on this browser for an hour, not a week.
    cookieOptions(order.guestReturn ? 60 * 60 : 60 * 60 * 24 * 7),
  );
  redirect(`${localePath(routes.orderConfirmed, locale)}${late ? "?payment=late" : ""}`);
}

type Completion =
  | Placed
  /** The gateway has not confirmed the payment: Medusa's "was not authorized with the provider". */
  | { pending: true }
  /** Another request (the gateway's notification, a second tab) is completing this cart now, or the
   *  backend cannot take orders for a moment. `limited`: this cart was asked about too often. */
  | { busy: true; limited?: true }
  /** There is no such cart any more. */
  | { gone: true }
  /** The order was placed more than 24 hours ago: its confirmation does not open again. */
  | { earlier: true }
  /** Paid, and the order is another customer's: not shown to this shopper. */
  | { received: true }
  /** Sold out, and the backend knows that no money was taken (bKash, before it is confirmed). */
  | { soldOut: true }
  /** Anything else (stock, a changed cart, our own server): the shopper may already have paid. */
  | { problem: string; unfinished?: true };

/**
 * What the backend adds to an order without a payment record: not to be shown as placed. An answer
 * without an order number is no order either (issue 2119).
 */
const progressOf = (result: object) => {
  const { order, order_progress } = result as {
    order?: { id?: unknown } | null;
    order_progress?: unknown;
  };
  return order_progress ?? (typeof order?.id === "string" ? undefined : "unfinished");
};

/**
 * Medusa's answers while the gateway has not said "paid": it said so just now, or it had said so
 * before and still does (the backend asked once more, issue 2101).
 */
const NOT_AUTHORIZED = /not authorized with the provider|payment sessions are required/i;
/** Medusa's answer (409) while another request holds the cart: its error handler rewords it. */
const BUSY = /already being completed|conflicted with another request/i;
/** The part of it for a request that waited too long for another one of the same cart. */
const WAITED = /conflicted with another request/i;
/** Our backend's answer (409 `order_placed`) for a cart whose order is older than 24 hours. */
const ORDERED_BEFORE = /order was placed from this cart/i;
/** Medusa's answer to a change of a cart that has become an order. */
const COMPLETED = /is already completed/i;

/** The backend's own answer (its src/lib/payments/short-order.ts SOLD_OUT_NOT_CHARGED). */
const SOLD_OUT = /^Sold out .*No money was taken/;

/** Completes a cart that went to a gateway; the backend asks the gateway before it does. */
async function completeGatewayCart(cartId: string): Promise<Completion> {
  try {
    const result = await medusa().store.cart.complete(cartId, {}, await backendClientHeaders());
    if (result.type === "order") {
      const progress = progressOf(result);
      if (progress === "running") return { busy: true };
      if (progress) return { problem: "the order was not finished", unfinished: true };
      return placed(result);
    }
    // Medusa answers 200 with the cart only for payment-authorization errors.
    return { pending: true };
  } catch (err) {
    if (!(err instanceof FetchError)) throw err;
    if (err.status === 404) return { gone: true };
    if (ORDERED_BEFORE.test(err.message)) return { earlier: true };
    if (cartRefusal(err) === "paid") return { received: true };
    // Another customer's cart without an open payment: the gateway said no.
    if (cartRefusal(err)) return { pending: true };
    // Not a problem with the order: it can be completed in a moment.
    if (err.status === 429) return { busy: true, limited: true };
    if (BUSY.test(err.message) || isTryAgain(err)) return { busy: true };
    if (SOLD_OUT.test(err.message)) return { soldOut: true };
    return NOT_AUTHORIZED.test(err.message) ? { pending: true } : { problem: err.message };
  }
}

/** After this long without an answer the backend cannot say what became of the order. */
const LOOKUP_MS = 15_000;

/**
 * What this browser's cart became, when the answer to "Place order" never arrived (issue 1847):
 * its order, or how far that is; null when there is none to show; throws when the backend did not
 * say. The backend checks the phone, or the customer's session
 * (apps/backend src/api/store/orders/placed). Not the SDK: it drops the code of a 404.
 */
async function orderOfThisCart(
  phone: string,
): Promise<{ order: Placed; pickup: boolean } | "running" | "unfinished" | null> {
  const cart_id = await cartInBrowser();
  if (!cart_id) return null;
  const env = serverEnv();
  const res = await fetch(`${env.MEDUSA_BACKEND_URL}/store/orders/placed`, {
    method: "POST",
    headers: {
      ...(await backendClientHeaders()),
      ...(env.MEDUSA_PUBLISHABLE_KEY && { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }),
      "content-type": "application/json",
    },
    body: JSON.stringify({ cart_id, phone }),
    cache: "no-store",
    signal: AbortSignal.timeout(LOOKUP_MS),
  });
  const found = (await res.json()) as {
    code?: unknown;
    status?: unknown;
    order_id?: unknown;
    order_token?: string | null;
    pickup?: boolean;
  } | null;
  // Only this is a clear "no order". Any other 404 may come from a backend without this route.
  if (res.status === 404 && found?.code === "no_placed_order") return null;
  if (res.ok && (found?.status === "running" || found?.status === "unfinished"))
    return found.status;
  if (!res.ok || typeof found?.order_id !== "string") throw new Error(`answer ${res.status}`);
  return {
    order: { orderId: found.order_id, token: found.order_token ?? null, guestReturn: false },
    pickup: found.pickup === true,
  };
}

/**
 * An order may be there: asks the backend once. A finished one opens its confirmation; `none` is
 * the answer when there is no order to show.
 */
async function earlierOrder(
  v: CheckoutInput,
  none: "empty" | "noAnswer" | "error",
): Promise<PlaceOrderState> {
  let found: Awaited<ReturnType<typeof orderOfThisCart>>;
  try {
    found = await orderOfThisCart(v.phone);
  } catch (err) {
    console.error("place order: could not look up the order of this cart", err);
    return { status: "unsure" };
  }
  if (!found) return { status: none };
  if (found === "running") return { status: "noAnswer" };
  if (found === "unfinished") return { status: "unfinished" };
  return finish(found.order, found.pickup, v.locale);
}

/**
 * Not "the gateway has not confirmed": the shopper may have paid and still has no order. Staff
 * find this line and the payment in the merchant panel (docs/runbooks/online-payments.md).
 */
const logUnplaced = (cartId: string, problem: string) =>
  console.error(`[payments] cart ${cartId}: paid at gateway? completion failed: ${problem}`);

/**
 * Its reads have no short limit, here and in `confirmPayment` (read-limit.ts): a cart that could
 * not be read must not let the shopper go on as if there were no payment to wait for. So "noAnswer"
 * always means that the answer was lost, never that the shop stopped waiting for it.
 */
export async function placeOrder(prev: PlaceOrderState, form: FormData): Promise<PlaceOrderState> {
  return withReadLimit(null, () => tryOrder(prev, form));
}

/** The price check no longer finds the cart that was open just before. */
const ORDERED = new Error("the cart has become an order");

/**
 * `again`: the second try after a price refusal, which then shows the shopper what changed. With
 * the coupon the first try had: the refusal may have taken it off the cart.
 */
async function tryOrder(
  prev: PlaceOrderState,
  form: FormData,
  again?: { coupon: string | undefined },
): Promise<PlaceOrderState> {
  const lost = answerLost(prev);
  const parsed = parseCheckout(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors, lost };
  const v = parsed.value;
  // This press made no order; an earlier one still may have.
  const failed: PlaceOrderState = { status: lost ?? "error" };

  // A payment is open or failed (another tab, or the way back from the gateway was lost): the
  // gateway is asked first, and one that was paid becomes its order. Otherwise nothing replaces it here, so nobody
  // pays twice for one cart: checkout asks once more and shows what to do (issue 1887).
  let open = false;
  let paid: Placed | undefined;
  let busy = false;
  let closed = false;
  let refused: ReturnType<typeof cartRefusal> = null;
  try {
    const cart = await getCart();
    closed = !cart;
    const payment = cart && gatewayPayment(cart);
    // One that failed too: it may have been paid on a second try, and what follows would drop it.
    open = !!payment;
    if (open) {
      const completion = await completeGatewayCart(cart!.id);
      if ("orderId" in completion) paid = completion;
      // Sold out before the money was taken: the return page says so and cancels the payment.
      busy = "busy" in completion || "received" in completion || "soldOut" in completion;
      if ("unfinished" in completion) {
        logUnplaced(cart!.id, completion.problem);
        return { status: "unfinished" };
      }
      if (payment === "failed" && ("pending" in completion || "problem" in completion)) {
        // Every method is free only when the gateway was asked and it still failed. An error may
        // have come before the question, and "pending" is also the answer when money came that
        // staff decide about (issue 2267).
        const answer = await askOpenPayment(cart!.id);
        const now = await getCart();
        closed = !now;
        open =
          answer === "unknown" || answer === "held" || (!!now && gatewayPayment(now) === "pending");
      }
      if (open && "problem" in completion) logUnplaced(cart!.id, completion.problem);
    }
  } catch (err) {
    refused = cartRefusal(err);
    if (!refused) console.error("place order: could not check for an open payment", err);
  }
  if (paid) {
    const pickup = (await cookies()).get(PAY_COOKIE)?.value === "pickup";
    return finish(paid, pickup, v.locale);
  }
  if (busy || (refused && refused !== "other"))
    redirect(localePath(routes.paymentReturn, v.locale));
  if (open) redirect(localePath(routes.checkout, v.locale));
  if (refused) {
    // An earlier press may still make an order of this cart: a copy of it could be a second one.
    if (lost) return { status: "unsure" };
    // The session ended with this page open: the order goes on in a cart of the shopper's own.
    let review: boolean;
    try {
      const cartId = (await cartInBrowser())!;
      const renewed = await renewCart(cartId, await backendClientHeaders());
      review = renewed.total_changed || renewed.skipped > 0;
    } catch (err) {
      if (hasPayment(err)) redirect(localePath(routes.paymentReturn, v.locale));
      console.error("place order: could not renew the cart", err);
      // An order of this cart is being placed now, by another tab or an earlier press.
      if (err instanceof FetchError && BUSY.test(err.message)) return { status: "noAnswer" };
      // Another tab ordered it just before.
      if (cartGone(err)) return earlierOrder(v, "empty");
      return failed;
    }
    // Never an order for another total than the page showed.
    if (review) redirect(localePath(routes.checkout, v.locale));
  }

  // Ordered already: pressed again after a lost answer, or in another tab.
  if (closed) return earlierOrder(v, "empty");

  /** The placed order, or the payment provider's page where the shopper pays first. */
  let done: { order: Placed; pickup: boolean } | string;
  let completing = false;
  // Not after an earlier press without an answer: that one may have placed the order.
  const tryAgain: PlaceOrderState = { status: lost ?? "tryAgain" };
  let coupon: string | undefined;
  try {
    const cart = await getCart();
    if (!cart?.items?.length) return { status: "empty" };
    coupon = toCartView(cart).coupon;
    const sdk = medusa();
    const headers = await backendClientHeaders();

    // Today's prices go on the cart first: delivery, coupon and payment rules depend on them.
    const seen = parseSeen(form.get("seen"));
    const prices = await checkCartPrices(cart.id, seen);
    // The cart was open a moment ago: an earlier press has become the order.
    if (prices.status === "empty") throw ORDERED;
    // An earlier press holds the cart, or its answer was lost: there may be an order.
    if (prices.status === "busy") return { status: "noAnswer" };
    if (prices.status === "tryAgain") return tryAgain;
    if (prices.status === "error") return failed;
    if (prices.status === "unavailable") return { ...prices, lost };
    if (prices.status === "paying") redirect(localePath(routes.paymentReturn, v.locale));
    // A payment was opened in another tab just now.
    if (prices.status === "open") redirect(localePath(routes.checkout, v.locale));

    const choices = await listShippingChoices(cart.id);
    const option =
      v.method === "delivery"
        ? choices.find((c) => !c.pickup && c.code === deliveryCodeFor(v.address!.district))
        : choices.find((c) => c.pickup && c.id === v.method);
    if (!option) {
      if (v.method === "delivery") {
        return { status: "zoneOff", district: v.address!.district, lost };
      }
      // The page still showed pickup, but the backend no longer offers it (issue 1462).
      return !choices.some((c) => c.pickup)
        ? { status: "pickupOff", lost }
        : { status: "invalid", errors: { method: "invalid" }, lost };
    }

    const shippingAddress = toShippingAddress(v);
    await sdk.store.cart.update(
      cart.id,
      {
        ...(v.email ? { email: v.email } : {}),
        shipping_address: shippingAddress,
        // Exactly the keys the backend allows on store carts (#720): the order email's language
        // (#487) and the shopper's note for staff ("" when none). Nothing else is passed through.
        metadata: { locale: v.locale, note: v.note ?? "" },
      },
      {},
      headers,
    );
    await sdk.store.cart.addShippingMethod(cart.id, { option_id: option.id }, {}, headers);

    // The shopper's choice must be one the backend offers for this cart now; without a choice
    // (one method only) it is the first.
    // Now that the cart has its address, the admin rules (#494: amount, district) are applied.
    const { payment_methods } = await getPaymentMethods(cart.id, v.locale);
    const chosen = form.get("payment");
    const method = chosen ? payment_methods.find((m) => m.code === chosen) : payment_methods[0];
    if (!method) return { status: "invalid", errors: { payment: "invalid" }, lost };
    const { cart: fresh } = await sdk.store.cart.retrieve(cart.id, {}, headers);

    // The cart now holds everything the order will cost. Anything the page showed differently is
    // shown and confirmed first, before a payment starts.
    const now = {
      cart: toCartView(fresh),
      option: option.id,
      payment: method.code,
      feePercent: method.fee_percent ?? 0,
    };
    const changes = priceChanges(seen, prices.answer, now, again?.coupon);
    if (changes) {
      refresh(); // the page's own amounts
      return {
        status: "price_changed",
        changes,
        shown: shownNow(now),
        charges: {
          ...(prev.status === "price_changed" ? prev.charges : {}),
          [option.id]: now.cart.shipping ?? 0,
        },
        values: { ...v, payment: method.code },
        lost,
      };
    }

    if (onlinePaymentCode(method.provider_id)) {
      let url: unknown;
      try {
        const { payment_collection } = await sdk.store.payment.initiatePaymentSession(
          fresh,
          {
            provider_id: method.provider_id,
            // Shown on the gateway's page only. The amount is the backend's own cart total.
            data: {
              locale: v.locale,
              shopper: {
                name: v.name,
                email: v.email,
                phone: v.phone,
                address: shippingAddress.address_1,
                city: shippingAddress.city,
              },
            },
          },
          {},
          headers,
        );
        url = payment_collection.payment_sessions?.find(
          (s) => s.provider_id === method.provider_id && s.status === "pending",
        )?.data?.redirect_url;
      } catch (err) {
        // An earlier payment for this cart was received, but it can't become an order now: the
        // return page says so, and that nobody should pay again (issue 1795).
        if (hasPayment(err)) redirect(localePath(routes.paymentReturn, v.locale));
        // Too little stock: no new payment was started.
        if (isStockError(err)) return outOfStock();
        if (isTryAgain(err) || (err instanceof FetchError && WAITED.test(err.message)))
          return tryAgain;
        if (isCouponWait(err)) return { status: "couponWait" };
        // Or the cart became an order meanwhile, in another tab: below, that order is shown.
        const ordered = err instanceof FetchError && COMPLETED.test(err.message);
        if (cartRefusal(err) === "open" || isPriceRefusal(err) || ordered || cartGone(err))
          throw err;
        console.error("payment gateway refused", err);
        return { status: "gateway" };
      }
      if (!isGatewayPage(url)) return { status: "gateway" };
      (await cookies()).set(
        PAY_COOKIE,
        option.pickup ? "pickup" : "delivery",
        cookieOptions(86400),
      );
      done = url;
    } else {
      await sdk.store.payment.initiatePaymentSession(
        fresh,
        { provider_id: method.provider_id },
        {},
        headers,
      );
      completing = true;
      const result = await sdk.store.cart.complete(cart.id, {}, headers);
      if (result.type !== "order") {
        if (STOCK.test(result.error?.message ?? "")) return outOfStock();
        console.error("cart complete refused", result.error);
        return earlierOrder(v, "error");
      }
      // The cart belongs to an earlier order that has no payment record.
      const progress = progressOf(result);
      if (progress) return { status: progress === "running" ? "noAnswer" : "unfinished" };
      done = { order: placed(result), pickup: option.pickup };
    }
  } catch (err) {
    unstable_rethrow(err); // a redirect
    if (isPriceRefusal(err) && !again) return tryOrder(prev, form, { coupon });
    const says = (text: RegExp) => err instanceof FetchError && text.test(err.message);
    // An earlier press became the order while this one was on its way: show that order.
    // Or the cart is gone: its customer's data was deleted meanwhile.
    if (err === ORDERED || says(COMPLETED) || cartGone(err)) return earlierOrder(v, "empty");
    // Staff are deciding about an earlier payment for this cart: no order in cash next to it.
    if (hasPayment(err)) redirect(localePath(routes.paymentReturn, v.locale));
    if (isStockError(err)) return outOfStock();
    if (isTryAgain(err)) return tryAgain;
    // A payment was opened in another tab just now.
    if (cartRefusal(err) === "open") redirect(localePath(routes.checkout, v.locale));
    // Refused at the last step: then there certainly is no order.
    if (err instanceof FetchError && PICKUP_OFF.test(err.message))
      return { status: "pickupOff", lost: completing ? undefined : lost };
    console.error("place order failed", err);
    // An earlier press is being completed now, and holds the cart.
    if (says(BUSY)) return { status: "noAnswer" };
    // Before the last step this press made no order, but one whose answer was lost still may.
    if (!completing) return failed;
    // The backend looked at the cart and refused the order (4xx): there is none.
    if (err instanceof FetchError && !!err.status && err.status < 500) return { status: "error" };
    // No answer to the last step.
    return earlierOrder(v, "noAnswer");
  }

  // Not left to the form: saving the cookie renders checkout again, which now shows the open payment
  // in the form's place.
  if (typeof done === "string") {
    // Pressed before the scripts were ready, it is a plain form post, and our own `form-action`
    // policy stops one that leads to another site: checkout has the link to the payment page.
    const byScript = (await requestHeaders()).has("next-action");
    redirect(byScript ? done : localePath(routes.checkout, v.locale));
  }
  return finish(done.order, done.pickup, v.locale);
}

export type ConfirmPaymentState =
  /** The gateway has not confirmed the payment (yet): the shopper may check again. */
  | { status: "pending"; payment?: string }
  /**
   * The gateway did not answer: nobody knows yet whether the shopper paid. `limited`: it was not
   * asked, because this cart was asked about too often; the page stops asking by itself.
   */
  | { status: "unsure"; payment?: string; limited?: true }
  /** The cart has another payment than the one this page asks about: that one is left alone. */
  | { status: "replaced" }
  /** Nothing is waiting for a payment here. */
  | { status: "none" }
  /**
   * Paid, and the order is in the account that started the payment: nothing is shown of it. The
   * page says so and then calls `leavePaidCart`.
   */
  | { status: "received" }
  /** Sold out before the payment was confirmed: no money was taken, and there is no order. */
  | { status: "soldOut" }
  /** The order could not be placed for another reason; the shopper may have paid. Staff follow up. */
  | {
      status: "problem";
      /** The cart is another customer's: this shopper can go on with a new one (`leavePaidCart`). */
      canLeave?: true;
    };

/**
 * The shopper is back from the payment gateway (#210). Nothing from the gateway's return URL is
 * read: the cart is the one in this browser's cookie, and completing it makes the backend ask
 * the gateway about that cart's own payment. So opening this page by hand, twice, or with
 * somebody else's link can only ever confirm a payment this shopper really made. Completing an
 * already completed cart returns its order, which makes refresh and back safe.
 *
 * `paying`: the payment the page asked about first (`payment` of an earlier answer). It only stops
 * the page when the cart has another one by now (issue 2270); it never chooses what is confirmed.
 */
export async function confirmPayment(
  locale: "en" | "bn",
  paying?: string,
): Promise<ConfirmPaymentState> {
  return withReadLimit(null, () => confirm(locale, paying));
}

async function confirm(locale: "en" | "bn", paying?: string): Promise<ConfirmPaymentState> {
  const jar = await cookies();
  const cartId = await cartInBrowser();
  if (!cartId) {
    if (jar.get(ORDER_COOKIE)) redirect(localePath(routes.orderConfirmed, locale));
    return { status: "none" };
  }
  const sdk = medusa();
  const headers = await backendClientHeaders();
  let foreign = false;
  let payment = paying;
  let replaced = false;
  let noAnswer = false;
  let needsCheck = false;
  /** The state of this cart's gateway payment, or null when it has none. */
  const waiting = async () => {
    try {
      const { cart } = await sdk.store.cart.retrieve(cartId, {}, headers);
      const session = gatewaySession(cart);
      // Once the cart is ordered, its order is shown, whichever payment paid it.
      replaced = !cart.completed_at && !!payment && !!session && session.id !== payment;
      payment ??= session?.id;
      noAnswer = !!session?.noAnswer;
      needsCheck = !!session?.needsCheck;
      return gatewayPayment(cart);
    } catch (err) {
      if (err instanceof FetchError && err.status === 404) return null;
      // The session ended while paying: the backend keeps the cart from us, but says whether its
      // payment is still open, and completes it.
      const refusal = cartRefusal(err);
      foreign = !!refusal;
      if (refusal) return refusal === "paying" ? "pending" : refusal;
      throw err;
    }
  };

  // The gateway said no (declined, cancelled, expired): no order, the cart is kept. Back to
  // checkout, which says so this once (issue 2265) and offers every method again.
  const failed = `${localePath(routes.checkout, locale === "bn" ? "bn" : "en")}?payment=failed`;

  // Only a cart that went to a gateway is completed here.
  const before = await waiting();
  if (!before) return { status: "none" };
  if (replaced) return { status: "replaced" };
  if (before === "paid") return { status: "received" };
  // "other" may be a payment started long ago that was paid after all, and "failed" one that was
  // paid on a second try: completing asks before giving up.
  const completion = await completeGatewayCart(cartId);
  if ("gone" in completion) return { status: "none" };
  if ("received" in completion) return { status: "received" };
  if ("soldOut" in completion) return { status: "soldOut" };
  if ("earlier" in completion) {
    // Order number and phone open it there; this browser starts with an empty cart.
    await leavePaidCart();
    redirect(localePath(routes.trackOrder, locale));
  }
  if ("problem" in completion) {
    // Cancelled in another tab at this moment: there is no payment any more.
    if (!(await waiting())) return { status: "none" };
    logUnplaced(cartId, completion.problem);
    return { status: "problem", ...(foreign ? { canLeave: true as const } : {}) };
  }
  // Busy = somebody else is completing it: "pending" makes the page ask again in a moment.
  if ("busy" in completion) {
    return completion.limited
      ? { status: "unsure", limited: true, payment }
      : { status: "pending", payment };
  }
  if ("pending" in completion) {
    const after = await waiting();
    // Cancelled in another tab at this moment: there is no payment any more.
    if (!after) return { status: "none" };
    if (replaced) return { status: "replaced" };
    // Not failed: money came, and staff look at it. Nobody is asked to pay again (issue 2267).
    // Asking puts it on their list now, not at the next payment check. It never throws: without an
    // answer the page is the same.
    if (after === "failed" && needsCheck) {
      await askOpenPayment(cartId);
      return { status: "problem" };
    }
    if (after !== "pending") redirect(failed);
    // Kept by the backend as it asked just now. Another customer's cart does not say it.
    return { status: noAnswer ? "unsure" : "pending", payment };
  }
  return finish(completion, jar.get(PAY_COOKIE)?.value === "pickup", locale === "bn" ? "bn" : "en");
}

/**
 * After the return page has told the shopper about the payment of a cart that is not theirs: this
 * browser forgets that cart, and starts with an empty one. Nothing else is changed.
 */
export async function leavePaidCart(): Promise<void> {
  const jar = await cookies();
  jar.delete(CART_COOKIE);
  jar.delete(PAY_COOKIE);
}

/** "unknown": the gateway or the shop did not answer; nothing was changed. */
export type CancelPaymentState = { status: "idle" | "unknown" };

/**
 * "Cancel payment and change the cart" (issue 1887). The backend asks the gateway first: a payment
 * that was taken after all places the order, and the confirmation page says why.
 */
export async function cancelPayment(
  _prev: CancelPaymentState,
  form: FormData,
): Promise<CancelPaymentState> {
  const locale = form.get("locale") === "bn" ? "bn" : "en";
  const cart = localePath(routes.cart, locale);
  const cartId = await cartInBrowser();
  if (!cartId) redirect(cart);
  const headers = await backendClientHeaders();
  let status: "cancelled" | "cancelled_paid" | "paid" | "ordered" | "unknown";
  try {
    ({ status } = await medusa().client.fetch<{ status: typeof status }>(
      `/store/carts/${encodeURIComponent(cartId)}/cancel-payment`,
      { method: "POST", headers },
    ));
  } catch (err) {
    // Another customer's cart by now, or gone: the cart page knows the way on.
    if (cartRefusal(err) || (err instanceof FetchError && err.status === 404)) redirect(cart);
    console.error("cancel payment failed", err);
    return { status: "unknown" };
  }
  if (status === "unknown") return { status };
  const jar = await cookies();
  if (status === "cancelled" || status === "cancelled_paid") {
    jar.delete(PAY_COOKIE);
    // Signed in while the payment was open: the cart could not become theirs then.
    if (jar.has(AUTH_COOKIE)) {
      await medusa()
        .store.cart.transferCart(cartId, {}, headers)
        .catch((err: unknown) => console.warn("cart not linked to the customer", err));
    }
    redirect(`${cart}?payment=${status}`);
  }
  const completion = await completeGatewayCart(cartId).catch((err: unknown) => {
    console.error("cancel payment: paid, but the order is not placed yet", err);
    return null;
  });
  // Not placed yet: the return page asks again and says what is going on.
  if (!completion || !("orderId" in completion)) redirect(localePath(routes.paymentReturn, locale));
  return finish(completion, jar.get(PAY_COOKIE)?.value === "pickup", locale, status === "paid");
}
