import { refreshCartItemsWorkflow } from "@medusajs/medusa/core-flows";
import { removePaymentFee } from "../../lib/payments/payment-fee";

/**
 * The online-payment fee (issue 494) is added last, when a payment session is created
 * (lib/payments/payment-fee.ts). Every cart change (items, address, delivery, promotions) runs
 * this refresh, and this hook is its first step: the fee line goes before Medusa re-prices
 * delivery (free delivery looks at the items total) and updates the payment collection. So the
 * fee never decides free delivery or a method's min/max, and a stale fee never stays on a
 * changed cart. The hook is Medusa's pricing-context hook; it adds no pricing context.
 */
refreshCartItemsWorkflow.hooks.setPricingContext(async ({ cart_id }, { container }) => {
  await removePaymentFee(container, cart_id);
});
