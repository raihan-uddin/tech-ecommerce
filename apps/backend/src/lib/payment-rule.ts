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
