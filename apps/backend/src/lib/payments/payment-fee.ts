import type {
  BigNumberInput,
  ICartModuleService,
  MedusaContainer,
} from "@medusajs/framework/types";
import { BigNumber, ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { createWorkflow } from "@medusajs/framework/workflows-sdk";
import { refreshPaymentCollectionForCartWorkflow } from "@medusajs/medusa/core-flows";
import { paymentFee, paymentFeeOf, paymentRules } from "../settings/schemas";
import { SHOP_SETTINGS_MODULE } from "../../modules/shop-settings";
import type ShopSettingsModuleService from "../../modules/shop-settings/service";
import { GATEWAYS } from "./gateways";

/**
 * The customer's online-payment fee on a cart (issue 494). The fee is one custom line item
 * (no variant, `metadata.payment_fee`), written only here:
 *
 * - `applyPaymentFee` runs as a payment session is created (Store API middleware): it removes
 *   any fee line, works out the fee for the chosen method from the cart total without it
 *   (items + delivery, free delivery already decided) and the saved percent, adds the line and
 *   sets the payment collection to the new total. So a gateway session is always opened for
 *   the total with the fee, and cash on delivery or pay at showroom never carries one.
 * - `removePaymentFee` runs first thing in every cart refresh (workflows/hooks/payment-fee.ts),
 *   before Medusa re-prices delivery: the fee never counts towards free delivery or the
 *   min/max rules, and any change to items, address or delivery drops it until the next
 *   payment session puts it back.
 *
 * Nothing from the browser is read: the percent comes from Admin → Payments, the base from
 * Medusa's own cart total.
 */

type Line = { id: string; metadata?: Record<string, unknown> | null };

async function feeLineIds(container: MedusaContainer, cartId: string): Promise<string[]> {
  const cartModule = container.resolve<ICartModuleService>(Modules.CART);
  const lines = (await cartModule.listLineItems(
    { cart_id: cartId },
    { select: ["id", "metadata"] },
  )) as Line[];
  return lines.filter((l) => paymentFeeOf(l)).map((l) => l.id);
}

/** Deletes the cart's fee line, if any; true when one was removed. No other refresh. */
export async function removePaymentFee(container: MedusaContainer, cartId: string) {
  const ids = await feeLineIds(container, cartId);
  if (ids.length) await container.resolve<ICartModuleService>(Modules.CART).deleteLineItems(ids);
  return ids.length > 0;
}

/**
 * Sets the payment collection to the cart total, for a caller that already holds the cart's lock:
 * Medusa's workflow takes that lock itself, except when it runs inside another workflow.
 */
export const refreshPaymentCollectionInCartLock = createWorkflow(
  "refresh-payment-collection-in-cart-lock",
  (input: { cart_id: string }) => {
    refreshPaymentCollectionForCartWorkflow.runAsStep({ input });
  },
);

/** The saved fee percent of the method `providerId` stands for; 0 for anything but a gateway. */
export async function feePercentFor(container: MedusaContainer, providerId: unknown) {
  const code = GATEWAYS.find((g) => g.provider_id === providerId)?.code;
  if (!code) return 0;
  const rules = paymentRules(
    await container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE).getSetting("payments"),
  );
  return rules.find((r) => r.code === code)?.fee_percent ?? 0;
}

/**
 * Puts the right fee for `providerId` on the cart of `paymentCollectionId` and sets the payment
 * collection to the cart total. Returns the fee (0 = none).
 */
export async function applyPaymentFee(
  container: MedusaContainer,
  paymentCollectionId: string,
  providerId: unknown,
): Promise<number> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data: collections } = await query.graph({
    entity: "payment_collection",
    fields: ["cart.id"],
    filters: { id: paymentCollectionId },
  });
  const cartId = (collections[0] as { cart?: { id?: string } | null } | undefined)?.cart?.id;
  // Not a cart's collection (or none): core answers as it always does.
  if (!cartId) return 0;

  const removed = await removePaymentFee(container, cartId);
  const percent = await feePercentFor(container, providerId);
  const code = GATEWAYS.find((g) => g.provider_id === providerId)?.code ?? "";
  let fee = 0;
  if (percent > 0) {
    const { data: carts } = await query.graph({
      entity: "cart",
      fields: ["total", "items.id"],
      filters: { id: cartId },
    });
    const cart = carts[0] as { total?: BigNumberInput; items?: unknown[] } | undefined;
    fee = cart?.items?.length ? paymentFee(new BigNumber(cart.total ?? 0).numeric, percent) : 0;
  }
  if (fee > 0) {
    await container.resolve<ICartModuleService>(Modules.CART).addLineItems([
      {
        cart_id: cartId,
        title: "Payment fee",
        quantity: 1,
        unit_price: fee,
        is_custom_price: true,
        requires_shipping: false,
        is_discountable: false,
        // Any VAT is inside the fee, never added on top of it.
        is_tax_inclusive: true,
        metadata: { payment_fee: { code, percent } },
      },
    ]);
  }
  // The collection (and so the session amount) follows the new total. Medusa drops sessions
  // opened for the old amount, exactly as when the shopper changes the cart.
  if (removed || fee > 0) {
    await refreshPaymentCollectionForCartWorkflow(container).run({ input: { cart_id: cartId } });
  }
  return fee;
}
