"use server";

import { FetchError } from "@medusajs/js-sdk";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { localePath } from "../../i18n/alternates.ts";
import { currentCustomer } from "../account.ts";
import { endSession } from "../auth-session.ts";
import { AUTH_COOKIE, backendClientHeaders } from "../backend-headers.ts";
import { CART_COOKIE, getCart } from "../cart.ts";
import { getPaymentMethods, listShippingChoices } from "../checkout-data.ts";
import {
  deliveryCodeFor,
  gatewayPayment,
  onlinePaymentCode,
  parseCheckout,
  PICKUP_OFF,
  toShippingAddress,
  type CheckoutErrors,
} from "../checkout.ts";
import { ORDER_COOKIE, orderCookieValue, PAY_COOKIE } from "../order.ts";
import { medusa } from "../medusa.ts";
import { routes } from "../routes.ts";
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
  | { status: "invalid"; errors: CheckoutErrors }
  /** No open cart (already ordered in another tab, or the cookie expired). */
  | { status: "empty" }
  | { status: "stock" }
  /** Store pickup was switched off after this page was rendered (issue 1462). */
  | { status: "pickupOff" }
  | { status: "error" }
  /** The backend cannot take orders for a moment: nothing was ordered, the cart is unchanged. */
  | { status: "tryAgain" }
  /** The payment provider could not start the payment: nothing was charged. */
  | { status: "gateway" }
  /** Send the browser to the payment provider's page. */
  | { status: "redirect"; url: string };

/** Medusa's "… does not have the required inventory" (add, update or complete). */
const STOCK = /inventory|stock/i;
const isStockError = (err: unknown) => err instanceof FetchError && STOCK.test(err.message);

const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge,
});

/** The order a completed cart answered with, and the token that opens it for a guest. */
type Placed = { orderId: string; token: string | null };

/** `order_token` from the backend's complete answer (security review L3), if any. */
const placed = (result: { order: { id: string } }): Placed => {
  const token = (result as { order_token?: unknown }).order_token;
  return { orderId: result.order.id, token: typeof token === "string" ? token : null };
};

/** The cart is done: remember the order for the confirmation page and go there. */
async function finish(order: Placed, pickup: boolean, locale: "en" | "bn"): Promise<never> {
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
    orderCookieValue(order.orderId, pickup, order.token, account),
    cookieOptions(60 * 60 * 24 * 7),
  );
  redirect(localePath(routes.orderConfirmed, locale));
}

type Completion =
  | Placed
  /** The gateway has not confirmed the payment: Medusa's "was not authorized with the provider". */
  | { pending: true }
  /** Another request (the gateway's notification, a second tab) is completing this cart now, or the
   *  backend cannot take orders for a moment. */
  | { busy: true }
  /** Anything else (stock, a changed cart, our own server): the shopper may already have paid. */
  | { problem: string };

/** Medusa's answer while the gateway has not said "paid". */
const NOT_AUTHORIZED = /not authorized with the provider/i;
/** Medusa's answer while another request holds the cart. */
const BUSY = /already being completed/i;

/** Completes a cart that went to a gateway; the backend asks the gateway before it does. */
async function completeGatewayCart(cartId: string): Promise<Completion> {
  try {
    const result = await medusa().store.cart.complete(cartId, {}, await backendClientHeaders());
    if (result.type === "order") return placed(result);
    // Medusa answers 200 with the cart only for payment-authorization errors.
    return { pending: true };
  } catch (err) {
    if (!(err instanceof FetchError)) throw err;
    // Not a problem with the order: it can be completed in a moment.
    if (BUSY.test(err.message) || isTryAgain(err)) return { busy: true };
    return NOT_AUTHORIZED.test(err.message) ? { pending: true } : { problem: err.message };
  }
}

const hasPendingGatewayPayment = (cart: {
  payment_collection?: { payment_sessions?: { provider_id: string; status: string }[] } | null;
}) =>
  (cart.payment_collection?.payment_sessions ?? []).some(
    (s) => s.status === "pending" && onlinePaymentCode(s.provider_id),
  );

export async function placeOrder(_prev: PlaceOrderState, form: FormData): Promise<PlaceOrderState> {
  const parsed = parseCheckout(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const v = parsed.value;

  // Back from a gateway and ordering again: the first payment may have gone through without
  // being confirmed (closed tab, slow gateway). Ask once more before anything replaces that
  // payment, so nobody pays twice for one cart.
  let paid: Placed | undefined;
  let busy = false;
  try {
    const cart = await getCart();
    if (cart && hasPendingGatewayPayment(cart)) {
      const completion = await completeGatewayCart(cart.id);
      if ("orderId" in completion) paid = completion;
      busy = "busy" in completion;
    }
  } catch (err) {
    console.error("place order: could not re-check a pending payment", err);
  }
  // The first payment is being confirmed right now: wait for it on the return page instead of
  // opening a second payment.
  if (busy) redirect(localePath(routes.paymentReturn, v.locale));
  if (paid) {
    const pickup = (await cookies()).get(PAY_COOKIE)?.value === "pickup";
    return finish(paid, pickup, v.locale);
  }

  let done: { order: Placed; pickup: boolean };
  try {
    const cart = await getCart();
    if (!cart?.items?.length) return { status: "empty" };
    const sdk = medusa();
    const headers = await backendClientHeaders();

    const choices = await listShippingChoices(cart.id);
    const option =
      v.method === "delivery"
        ? choices.find((c) => !c.pickup && c.code === deliveryCodeFor(v.address!.district))
        : choices.find((c) => c.pickup && c.id === v.method);
    if (!option) {
      // The page still showed pickup, but the backend no longer offers it (issue 1462).
      return v.method !== "delivery" && !choices.some((c) => c.pickup)
        ? { status: "pickupOff" }
        : { status: "invalid", errors: { method: "invalid" } };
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
    if (!method) return { status: "invalid", errors: { payment: "invalid" } };
    const { cart: fresh } = await sdk.store.cart.retrieve(cart.id, {}, headers);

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
        if (isTryAgain(err)) return { status: "tryAgain" };
        console.error("payment gateway refused", err);
        return { status: "gateway" };
      }
      if (typeof url !== "string" || !url.startsWith("https://")) return { status: "gateway" };
      (await cookies()).set(
        PAY_COOKIE,
        option.pickup ? "pickup" : "delivery",
        cookieOptions(86400),
      );
      return { status: "redirect", url };
    }

    await sdk.store.payment.initiatePaymentSession(
      fresh,
      { provider_id: method.provider_id },
      {},
      headers,
    );
    const result = await sdk.store.cart.complete(cart.id, {}, headers);
    if (result.type !== "order") {
      if (STOCK.test(result.error?.message ?? "")) return { status: "stock" };
      console.error("cart complete refused", result.error);
      return { status: "error" };
    }
    done = { order: placed(result), pickup: option.pickup };
  } catch (err) {
    if (isStockError(err)) return { status: "stock" };
    if (isTryAgain(err)) return { status: "tryAgain" };
    if (err instanceof FetchError && PICKUP_OFF.test(err.message)) return { status: "pickupOff" };
    console.error("place order failed", err);
    return { status: "error" };
  }

  return finish(done.order, done.pickup, v.locale);
}

export type ConfirmPaymentState =
  /** The gateway has not confirmed the payment (yet): the shopper may check again. */
  | { status: "pending" }
  /** Nothing is waiting for a payment here. */
  | { status: "none" }
  /** The order could not be placed for another reason; the shopper may have paid. Staff follow up. */
  | { status: "problem" };

/**
 * The shopper is back from the payment gateway (#210). Nothing from the gateway's return URL is
 * read: the cart is the one in this browser's cookie, and completing it makes the backend ask
 * the gateway about that cart's own payment. So opening this page by hand, twice, or with
 * somebody else's link can only ever confirm a payment this shopper really made. Completing an
 * already completed cart returns its order, which makes refresh and back safe.
 */
export async function confirmPayment(locale: "en" | "bn"): Promise<ConfirmPaymentState> {
  const jar = await cookies();
  const cartId = jar.get(CART_COOKIE)?.value;
  if (!cartId) {
    if (jar.get(ORDER_COOKIE)) redirect(localePath(routes.orderConfirmed, locale));
    return { status: "none" };
  }
  const sdk = medusa();
  const headers = await backendClientHeaders();
  /** The state of this cart's gateway payment, or null when it has none. */
  const waiting = async () => {
    try {
      const { cart } = await sdk.store.cart.retrieve(cartId, {}, headers);
      return gatewayPayment(cart);
    } catch (err) {
      if (err instanceof FetchError && err.status === 404) return null;
      throw err;
    }
  };

  // The gateway said no (declined, cancelled, expired): no order, the cart is kept. Back to
  // checkout, which says so and offers every method again.
  const failed = localePath(routes.checkout, locale === "bn" ? "bn" : "en");

  // Only a cart that went to a gateway is completed here.
  const before = await waiting();
  if (!before) return { status: "none" };
  if (before === "failed") redirect(failed);

  const completion = await completeGatewayCart(cartId);
  if ("problem" in completion) {
    // Not "the gateway has not confirmed": the shopper may have paid and still has no order.
    // Staff find this line and the payment in the merchant panel (docs/runbooks/online-payments.md).
    console.error(
      `[payments] cart ${cartId}: paid at gateway? completion failed: ${completion.problem}`,
    );
    return { status: "problem" };
  }
  // Busy = somebody else is completing it: "pending" makes the page ask again in a moment.
  if ("busy" in completion) return { status: "pending" };
  if ("pending" in completion) {
    if ((await waiting()) === "pending") return { status: "pending" };
    redirect(failed);
  }
  return finish(completion, jar.get(PAY_COOKIE)?.value === "pickup", locale === "bn" ? "bn" : "en");
}
