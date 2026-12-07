import "server-only";
import { backendClientHeaders } from "./backend-headers.ts";
import { isPaymentCode, type PaymentCode } from "./checkout.ts";
import { medusa } from "./medusa.ts";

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

/** `GET /store/shipping-options?cart_id=` (core): delivery inside / outside Dhaka and pickup. */
export async function listShippingChoices(cartId: string): Promise<ShippingChoice[]> {
  const { shipping_options } = (await medusa().store.fulfillment.listCartOptions(
    { cart_id: cartId },
    await backendClientHeaders(),
  )) as unknown as { shipping_options: RawOption[] };
  return shipping_options.map((o) => ({
    id: o.id,
    name: o.name,
    code: o.type?.code,
    pickup: o.service_zone?.fulfillment_set?.type === "pickup",
    amount: o.calculated_price?.calculated_amount ?? o.amount ?? 0,
  }));
}

export type { PaymentCode };
export interface PaymentMethod {
  provider_id: string;
  code: string;
  /** The name in the asked locale, from Admin → Payments (#494). */
  name: string;
  /** District ids the method is limited to; empty = every district. */
  districts: string[];
}
export interface PaymentMethods {
  shipping: "delivery" | "pickup" | null;
  payment_methods: PaymentMethod[];
  by_shipping: Record<"delivery" | "pickup", PaymentMethod[]>;
}
/** What the checkout form shows for one method. */
export type PaymentOption = { code: PaymentCode; name: string; districts: string[] };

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
    isPaymentCode(m.code) ? [{ code: m.code, name: m.name, districts: m.districts ?? [] }] : [],
  );
