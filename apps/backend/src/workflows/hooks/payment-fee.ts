import type { ICartModuleService, MedusaContainer } from "@medusajs/framework/types";
import { BigNumber, Modules } from "@medusajs/framework/utils";
import {
  listShippingOptionsForCartWithPricingWorkflow,
  refreshCartItemsWorkflow,
} from "@medusajs/medusa/core-flows";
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
  if (await removePaymentFee(container, cart_id)) await priceDelivery(container, cart_id);
});

/**
 * When the shopper chooses delivery again, Medusa (since 2.25) prices it before this refresh, with
 * the fee still in the items total, and the refresh does not price it again: delivery came out
 * free for a cart that was only over the free-delivery amount because of the fee. So a cart that
 * just lost its fee gets its delivery priced here. Medusa's own workflow for this
 * (refreshCartShippingMethodsWorkflow) cannot run here: it waits for the cart's lock, which the
 * refresh around this hook holds.
 */
async function priceDelivery(container: MedusaContainer, cartId: string) {
  const carts = container.resolve<ICartModuleService>(Modules.CART);
  const chosen = (await carts.listShippingMethods({ cart_id: cartId })).filter(
    (m) => m.shipping_option_id,
  );
  if (!chosen.length) return;
  const { result: options } = await listShippingOptionsForCartWithPricingWorkflow(container).run({
    input: {
      cart_id: cartId,
      options: chosen.map((m) => ({ id: m.shipping_option_id!, data: m.data })),
      is_return: false,
    },
  });
  const updates = chosen.flatMap((m) => {
    const price = options.find((o) => o.id === m.shipping_option_id)?.calculated_price;
    const amount = price?.calculated_amount;
    if (amount == null || new BigNumber(m.amount).numeric === new BigNumber(amount).numeric) {
      return [];
    }
    return [{ id: m.id, amount }];
  });
  if (updates.length) await carts.updateShippingMethods(updates);
}
