import type { BigNumberInput } from "@medusajs/framework/types";
import { BigNumber } from "@medusajs/framework/utils";
import { withoutPaymentFee, type PaymentMethodRule } from "./settings/schemas";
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

/** What the admin payment rules (#494) look at: the items total and the delivery district. */
export type CartFacts = {
  /** Sum of the cart's lines, delivery excluded, in whole taka. */
  itemTotal: number;
  /** District id of the delivery address ("dhaka"), or null while there is none. */
  district: string | null;
};

/**
 * Why an admin rule keeps this method off this cart, or null when it may be offered. A
 * district rule is checked only once the cart has a delivery address; the checkout form checks
 * it as the shopper picks a district, and completing the cart checks it again.
 */
export function ruleBlocks(
  rule: Pick<PaymentMethodRule, "min_order" | "max_order" | "districts"> | undefined,
  cart: CartFacts,
): "min_order" | "max_order" | "district" | null {
  if (!rule) return null;
  if (rule.min_order !== null && cart.itemTotal < rule.min_order) return "min_order";
  if (rule.max_order !== null && cart.itemTotal > rule.max_order) return "max_order";
  if (cart.district && rule.districts.length && !rule.districts.includes(cart.district)) {
    return "district";
  }
  return null;
}

/**
 * The items total the rules look at: Medusa's `item_total` less the online-payment fee line
 * (issue 494), which is added last and never decides which methods are offered. `items` need
 * `metadata` and `total`.
 */
export function itemsTotalWithoutFee(cart: {
  item_total?: BigNumberInput | null;
  items?: { metadata?: unknown; total?: BigNumberInput | null }[] | null;
}): number {
  const { fee } = withoutPaymentFee(
    (cart.items ?? []).map((i) => ({
      metadata: i.metadata,
      total: new BigNumber(i.total ?? 0).numeric,
    })),
  );
  return new BigNumber(cart.item_total ?? 0).numeric - fee;
}

export type OfferedMethod = {
  provider_id: string;
  code: string;
  /** The name in the asked locale (admin → Payments; English when the Bangla one is empty). */
  name: string;
  /** District ids the method is limited to; empty = every district. */
  districts: string[];
  /** The customer's fee for this method in percent (issue 494); 0 = none. */
  fee_percent: number;
  /** The logo uploaded in Admin → Payments (issue 1115), or null for the built-in icon. */
  logo: { url: string; width: number; height: number } | null;
};

/**
 * The methods the rules allow for this cart, in the admin's order, with their names. `methods`
 * are the ones the launch rule and the gateway switches offer; a method with no rule keeps its
 * place after the ruled ones.
 */
export function applyPaymentRules(
  methods: { provider_id: string; code: string }[],
  rules: PaymentMethodRule[],
  cart: CartFacts,
  locale: "en" | "bn",
): OfferedMethod[] {
  const position = (code: string) => {
    const i = rules.findIndex((r) => r.code === code);
    return i === -1 ? rules.length : i;
  };
  return methods
    .map((m) => ({ m, rule: rules.find((r) => r.code === m.code) }))
    .filter(({ rule }) => ruleBlocks(rule, cart) === null)
    .sort((a, b) => position(a.m.code) - position(b.m.code))
    .map(({ m, rule }) => ({
      provider_id: m.provider_id,
      code: m.code,
      name: (locale === "bn" && rule?.name.bn) || rule?.name.en || m.code,
      districts: rule?.districts ?? [],
      fee_percent: rule?.fee_percent ?? 0,
      logo: rule?.logo ?? null,
    }));
}
