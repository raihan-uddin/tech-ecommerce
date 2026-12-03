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
  parseCheckout,
  toShippingAddress,
  type CheckoutErrors,
} from "../checkout.ts";
import { ORDER_COOKIE } from "../order.ts";
import { medusa } from "../medusa.ts";
import { routes } from "../routes.ts";

// Place order (#209): save contact + address + locale on the cart, set the delivery method, open
// the one payment session the launch rule allows (#625), then complete. Medusa re-checks stock and
// the delivery/payment pair when completing, and completing twice returns the same order, so a
// double submit cannot create two orders.

export type PlaceOrderState =
  | { status: "idle" }
  | { status: "invalid"; errors: CheckoutErrors }
  /** No open cart (already ordered in another tab, or the cookie expired). */
  | { status: "empty" }
  | { status: "stock" }
  | { status: "error" };

/** Medusa's "… does not have the required inventory" (add, update or complete). */
const STOCK = /inventory|stock/i;
const isStockError = (err: unknown) => err instanceof FetchError && STOCK.test(err.message);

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

    await sdk.store.cart.update(
      cart.id,
      {
        ...(v.email ? { email: v.email } : {}),
        shipping_address: toShippingAddress(v),
        // Exactly the keys the backend allows on store carts (#720): the order email's language
        // (#487) and the shopper's note for staff ("" when none). Nothing else is passed through.
        metadata: { locale: v.locale, note: v.note ?? "" },
      },
      {},
      headers,
    );
    await sdk.store.cart.addShippingMethod(cart.id, { option_id: option.id }, {}, headers);

    const { payment_methods } = await getPaymentMethods(cart.id);
    const provider = payment_methods[0]?.provider_id;
    if (!provider) throw new Error(`no payment method for cart ${cart.id}`);
    const { cart: fresh } = await sdk.store.cart.retrieve(cart.id, {}, headers);
    await sdk.store.payment.initiatePaymentSession(fresh, { provider_id: provider }, {}, headers);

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

  const jar = await cookies();
  jar.delete(CART_COOKIE);
  // The confirmation page reads the order from this cookie: no order id in the URL to guess.
  jar.set(ORDER_COOKIE, `${done.orderId}:${done.pickup ? "pickup" : "delivery"}`, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  redirect(localePath(routes.orderConfirmed, v.locale));
}
