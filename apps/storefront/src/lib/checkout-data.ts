import "server-only";
import type { HttpTypes } from "@medusajs/types";
import { paymentFeeOf } from "@technova/clients/payment-fee";
import { backendClientHeaders } from "./backend-headers.ts";
import { gatewayPayment, isPaymentCode, type PaymentCode } from "./checkout.ts";
import type { PriceAnswer, SeenPrices } from "./checkout-price.ts";
import { serverEnv } from "./env.ts";
import { medusa } from "./medusa.ts";
import { isMediaImageUrl } from "./theme.ts";

// Per-cart checkout reads, uncached. Fees are the shipping options' live prices (seeded from
// client.json, edited in admin): never hard-coded in the storefront.

export interface ShippingChoice {
  id: string;
  name: string;
  /** Seeded type code: "delivery-dhaka" | "delivery-outside-dhaka" | "store-pickup". */
  code: string | undefined;
  pickup: boolean;
  amount: number;
}

type RawOption = {
  id: string;
  name: string;
  amount?: number | null;
  calculated_price?: { calculated_amount?: number | null } | null;
  type?: { code?: string } | null;
  service_zone?: { fulfillment_set?: { type?: string } | null } | null;
};

/**
 * `GET /store/shipping-options?cart_id=` (core): delivery inside / outside Dhaka and pickup. An
 * option without a price is left out: Medusa lists it, but refuses it on the cart.
 */
export async function listShippingChoices(cartId: string): Promise<ShippingChoice[]> {
  const { shipping_options } = (await medusa().store.fulfillment.listCartOptions(
    { cart_id: cartId },
    await backendClientHeaders(),
  )) as unknown as { shipping_options: RawOption[] };
  return shipping_options.flatMap((o) => {
    const amount = o.calculated_price?.calculated_amount ?? o.amount;
    if (typeof amount !== "number") return [];
    return [
      {
        id: o.id,
        name: o.name,
        code: o.type?.code,
        pickup: o.service_zone?.fulfillment_set?.type === "pickup",
        amount,
      },
    ];
  });
}

/** Longer than the backend waits for another request about the same cart (10 s). */
const PRICES_TIMEOUT_MS = 15_000;

export type CartPrices =
  /** Today's prices are on the cart; `answer` says what they were on the page, if different. */
  | { status: "ok"; answer: PriceAnswer | null }
  /** Products no longer sold or without a price, by name. */
  | { status: "unavailable"; products: string[] }
  /** The money for this cart is already taken. */
  | { status: "paying" }
  /** An online payment for this cart is open: nothing changes the cart. */
  | { status: "open" }
  /** No open cart. */
  | { status: "empty" }
  /** Another request holds the cart: the order may be on its way. */
  | { status: "busy" }
  /** The backend cannot take cart changes for a moment (503, issue 1797): nothing was changed. */
  | { status: "tryAgain" }
  /** Not known: no order at an unchecked price. */
  | { status: "error" };

/** `POST /store/carts/:id/prices` (issue 1814). Not the SDK: it drops the body of a 409. */
export async function checkCartPrices(
  cartId: string,
  seen: SeenPrices | null,
): Promise<CartPrices> {
  const env = serverEnv();
  try {
    const res = await fetch(`${env.MEDUSA_BACKEND_URL}/store/carts/${cartId}/prices`, {
      method: "POST",
      headers: {
        ...(await backendClientHeaders()),
        ...(env.MEDUSA_PUBLISHABLE_KEY && { "x-publishable-api-key": env.MEDUSA_PUBLISHABLE_KEY }),
        "content-type": "application/json",
      },
      body: JSON.stringify(
        seen
          ? {
              seen: {
                items_total: seen.items_total,
                lines: seen.lines,
                installations: seen.installations,
              },
            }
          : {},
      ),
      cache: "no-store",
      signal: AbortSignal.timeout(PRICES_TIMEOUT_MS),
    });
    if (res.ok) return { status: "ok", answer: null };
    const body = (await res.json()) as {
      type?: string;
      code?: string;
      lines?: { title: string }[];
    };
    if (body.code === "price_changed") {
      return { status: "ok", answer: body as unknown as PriceAnswer };
    }
    if (body.code === "lines_unavailable") {
      return { status: "unavailable", products: (body.lines ?? []).map((l) => l.title) };
    }
    if (body.code === "cart_paying") return { status: "paying" };
    if (body.code === "cart_payment_open") return { status: "open" };
    if (res.status === 503) return { status: "tryAgain" };
    // Not every 404: a backend that does not have this route yet says nothing about the cart.
    if (body.code === "no_open_cart") return { status: "empty" };
    // Medusa's answer while another request holds the cart.
    if (body.type === "conflict") return { status: "busy" };
    console.error("place order: price check refused", res.status, body.code);
  } catch (err) {
    console.error("place order: price check failed", err);
  }
  return { status: "error" };
}

/** Longer than the backend waits for the gateway (6 s). */
const OPEN_PAYMENT_TIMEOUT_MS = 10_000;

/**
 * What the gateway says about the payment that is open for this cart, asked before the shopper is
 * offered to pay it (issue 1887): "open" = not paid, "settled" = paid or over, "held" = money
 * came for this cart and staff decide about it, so no other payment starts, "unknown" = nobody
 * could say.
 */
export async function askOpenPayment(
  cartId: string,
): Promise<"open" | "settled" | "held" | "unknown"> {
  try {
    const { status } = await medusa().client.fetch<{ status?: unknown }>(
      `/store/carts/${encodeURIComponent(cartId)}/open-payment`,
      {
        headers: await backendClientHeaders(),
        cache: "no-store",
        signal: AbortSignal.timeout(OPEN_PAYMENT_TIMEOUT_MS),
      },
    );
    return status === "open" || status === "settled" || status === "held" ? status : "unknown";
  } catch (err) {
    console.error("open payment: could not ask the gateway", err);
    return "unknown";
  }
}

export type { PaymentCode };
export interface PaymentMethod {
  provider_id: string;
  code: string;
  /** The name in the asked locale, from Admin → Payments (#494). */
  name: string;
  /** District ids the method is limited to; empty = every district. */
  districts: string[];
  /** The online-payment fee in percent (Admin → Payments, issue 494); 0 = none. */
  fee_percent?: number;
  /** The logo uploaded in Admin → Payments (issue 1115); null = the built-in icon. */
  logo?: { url: string; width: number; height: number } | null;
}
export interface PaymentMethods {
  shipping: "delivery" | "pickup" | null;
  payment_methods: PaymentMethod[];
  by_shipping: Record<"delivery" | "pickup", PaymentMethod[]>;
}
/** What the checkout form shows for one method. */
export type PaymentOption = {
  code: PaymentCode;
  name: string;
  districts: string[];
  /** The fee the backend charges with this method, in percent; 0 = none (issue 494). */
  feePercent: number;
  /** The uploaded logo (issue 1115), only from the media host (media.<domain>); else none. */
  logo?: { url: string; width: number; height: number };
};

/**
 * `GET /store/carts/:id/payment-methods` (#625, #691, #494): COD for delivery, showroom for
 * pickup, then any online gateway the client has switched on, in the admin's order with the
 * admin's names in `locale`, leaving out what the admin rules exclude. The first is the default.
 */
export async function getPaymentMethods(
  cartId: string,
  locale: "en" | "bn" = "en",
): Promise<PaymentMethods> {
  return medusa().client.fetch<PaymentMethods>(`/store/carts/${cartId}/payment-methods`, {
    method: "GET",
    query: { locale },
    headers: await backendClientHeaders(),
  });
}

/** The methods this storefront knows, as the form wants them. */
export const paymentOptions = (methods: PaymentMethod[]): PaymentOption[] =>
  methods.flatMap((m) =>
    isPaymentCode(m.code)
      ? [
          {
            code: m.code,
            name: m.name,
            districts: m.districts ?? [],
            feePercent: m.fee_percent ?? 0,
            ...(isMediaImageUrl(m.logo?.url) ? { logo: m.logo! } : {}),
          },
        ]
      : [],
  );

/**
 * Back at checkout after the gateway said no (issue 494): the payment fee that payment added is
 * taken off the cart before delivery is priced again, because Medusa prices delivery on the
 * cart as it is and the fee must never make it free. Only for a failed payment: an open one
 * keeps its fee (the shopper may still be paying; placing the order again checks it first).
 * Removing the line also closes the failed session, as any cart change does.
 */
export async function withoutFailedPaymentFee(
  cart: HttpTypes.StoreCart,
): Promise<HttpTypes.StoreCart> {
  const lines = (cart.items ?? []).filter((i) => paymentFeeOf(i));
  if (!lines.length || gatewayPayment(cart) !== "failed") return cart;
  const headers = await backendClientHeaders();
  let latest = cart;
  for (const line of lines) {
    const { parent } = await medusa().store.cart.deleteLineItem(cart.id, line.id, {}, headers);
    if (parent) latest = parent;
  }
  return latest;
}
