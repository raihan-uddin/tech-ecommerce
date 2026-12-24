import "server-only";
import type { HttpTypes } from "@medusajs/types";
import { paymentFeeOf } from "@technova/clients/payment-fee";
import { backendClientHeaders } from "./backend-headers.ts";
import { gatewayPayment, isPaymentCode, type PaymentCode } from "./checkout.ts";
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
  /** The uploaded logo's address (issue 1115), only on the media host (media.<domain>); else none. */
  logo?: string;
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
            ...(isMediaImageUrl(m.logo?.url) ? { logo: m.logo!.url } : {}),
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
