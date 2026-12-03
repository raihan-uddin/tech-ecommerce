import "server-only";
import { backendClientHeaders } from "./backend-headers.ts";
import type { PaymentCode } from "./checkout.ts";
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
export interface PaymentMethods {
  shipping: "delivery" | "pickup" | null;
  payment_methods: { provider_id: string; code: PaymentCode }[];
  by_shipping: Record<"delivery" | "pickup", { provider_id: string; code: PaymentCode }[]>;
}

/**
 * `GET /store/carts/:id/payment-methods` (#625, #691): COD for delivery, showroom for pickup,
 * then any online gateway the client has switched on (#494). The first one is the default.
 */
export async function getPaymentMethods(cartId: string): Promise<PaymentMethods> {
  return medusa().client.fetch<PaymentMethods>(`/store/carts/${cartId}/payment-methods`, {
    method: "GET",
    headers: await backendClientHeaders(),
  });
}
