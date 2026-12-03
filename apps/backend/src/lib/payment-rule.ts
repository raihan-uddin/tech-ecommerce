import { COD_PROVIDER, SHOWROOM_PROVIDER } from "./seed-store";

/**
 * Launch payment rule (#625): returns the reason a cart may not be completed, or null.
 * `fulfillmentTypes` are the fulfilment-set types ("shipping" | "pickup") of the cart's
 * shipping methods; `providers` are the cart's active payment-session providers.
 */
export function paymentShippingError(
  providers: string[],
  fulfillmentTypes: string[],
): string | null {
  const pickup = fulfillmentTypes.length > 0 && fulfillmentTypes.every((t) => t === "pickup");
  if (providers.includes(SHOWROOM_PROVIDER) && !pickup) {
    return "Pay at showroom is only available with store pickup.";
  }
  if (providers.includes(COD_PROVIDER) && fulfillmentTypes.includes("pickup")) {
    return "Cash on delivery is only available with home delivery.";
  }
  return null;
}

export type Shipping = "delivery" | "pickup";

/**
 * Launch payment methods per shipping choice (#625): the rule above as a list the storefront
 * shows. Online gateways are never offered at launch, even if a region has them enabled.
 */
export const LAUNCH_PAYMENT_METHODS: Record<Shipping, { provider_id: string; code: string }[]> = {
  delivery: [{ provider_id: COD_PROVIDER, code: "cod" }],
  pickup: [{ provider_id: SHOWROOM_PROVIDER, code: "showroom" }],
};

/** "pickup" when every shipping method is a store pickup, "delivery" otherwise, null if none. */
export function shippingChoice(fulfillmentTypes: string[]): Shipping | null {
  if (!fulfillmentTypes.length) return null;
  return fulfillmentTypes.every((t) => t === "pickup") ? "pickup" : "delivery";
}
