"use server";

import { FetchError } from "@medusajs/js-sdk";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { localePath } from "../../i18n/alternates.ts";
import { backendClientHeaders } from "../backend-headers.ts";
import { CART_COOKIE, getCart } from "../cart.ts";
import { getPaymentMethods, listShippingChoices } from "../checkout-data.ts";
import {
  deliveryCodeFor,
  onlinePaymentCode,
  parseCheckout,
  toShippingAddress,
  type CheckoutErrors,
} from "../checkout.ts";
import { ORDER_COOKIE } from "../order.ts";
import { medusa } from "../medusa.ts";
import { routes } from "../routes.ts";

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
  | { status: "error" }
  /** The payment provider could not start the payment: nothing was charged. */
  | { status: "gateway" }
  /** Send the browser to the payment provider's page. */
  | { status: "redirect"; url: string };

/** Medusa's "… does not have the required inventory" (add, update or complete). */
const STOCK = /inventory|stock/i;
const isStockError = (err: unknown) => err instanceof FetchError && STOCK.test(err.message);

/** "delivery" | "pickup" while the shopper is at a gateway, for the confirmation page. */
const PAY_COOKIE = "tn_pay";

const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge,
});

/** The cart is done: remember the order for the confirmation page and go there. */
async function finish(orderId: string, pickup: boolean, locale: "en" | "bn"): Promise<never> {
  const jar = await cookies();
  jar.delete(CART_COOKIE);
  jar.delete(PAY_COOKIE);
  // The confirmation page reads the order from this cookie: no order id in the URL to guess.
  jar.set(
    ORDER_COOKIE,
    `${orderId}:${pickup ? "pickup" : "delivery"}`,
    cookieOptions(60 * 60 * 24 * 7),
  );
  redirect(localePath(routes.orderConfirmed, locale));
}

export async function placeOrder(_prev: PlaceOrderState, form: FormData): Promise<PlaceOrderState> {
  const parsed = parseCheckout(form);
  if (!parsed.ok) return { status: "invalid", errors: parsed.errors };
  const v = parsed.value;

  let done: { orderId: string; pickup: boolean };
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
    if (!option) return { status: "invalid", errors: { method: "invalid" } };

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
    const { payment_methods } = await getPaymentMethods(cart.id);
    const chosen = form.get("payment");
    const method = chosen ? payment_methods.find((m) => m.code === chosen) : payment_methods[0];
    if (!method) throw new Error(`no payment method for cart ${cart.id}`);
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
    done = { orderId: result.order.id, pickup: option.pickup };
  } catch (err) {
    if (isStockError(err)) return { status: "stock" };
    console.error("place order failed", err);
    return { status: "error" };
  }

  return finish(done.orderId, done.pickup, v.locale);
}

export type ConfirmPaymentState =
  /** No order: the payment failed or was cancelled. The cart is kept for another try. */
  | { status: "failed" }
  /** The gateway has not confirmed the payment (yet): the shopper may check again. */
  | { status: "pending" }
  /** Nothing is waiting for a payment here. */
  | { status: "none" };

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
      const sessions = (cart.payment_collection?.payment_sessions ?? []).filter((s) =>
        onlinePaymentCode(s.provider_id),
      );
      if (!sessions.length) return null;
      return cart.completed_at || sessions.some((s) => s.status === "pending")
        ? "pending"
        : "failed";
    } catch (err) {
      if (err instanceof FetchError && err.status === 404) return null;
      throw err;
    }
  };

  // Only a cart that went to a gateway is completed here.
  const before = await waiting();
  if (!before) return { status: "none" };
  if (before === "failed") return { status: "failed" };

  let orderId: string | undefined;
  try {
    const result = await sdk.store.cart.complete(cartId, {}, headers);
    if (result.type === "order") orderId = result.order.id;
  } catch (err) {
    // Medusa answers 4xx while the gateway has not confirmed the payment.
    if (!(err instanceof FetchError)) throw err;
  }
  if (!orderId) return { status: (await waiting()) === "pending" ? "pending" : "failed" };
  return finish(orderId, jar.get(PAY_COOKIE)?.value === "pickup", locale === "bn" ? "bn" : "en");
}
