import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";

/**
 * Free home delivery over a threshold (issue 964). The amount lives in one place only: Medusa's
 * prices on the home-delivery shipping options (every option of a "shipping" fulfillment set;
 * store pickup is not touched). Beside each fee, a "waiver" price of 0 with the rule
 * `item_total ≥ amount` makes Medusa price the option at 0: in the checkout list, on the cart's
 * shipping method (re-priced whenever the cart changes) and on the order. Nothing is stored in
 * `shop_settings`; the admin Delivery tab and Medusa's own shipping-option screen edit the same
 * prices.
 */

const WAIVER_RULE = "item_total";

type Rule = { attribute: string; operator: string; value: string };
type Price = {
  id: string;
  price_set_id: string;
  currency_code: string;
  amount: number;
  price_rules?: Rule[] | null;
};
/** A price as `pricing.addPrices` takes it back (what an undo re-creates). */
export type WaiverSnapshot = {
  priceSetId: string;
  prices: {
    amount: number;
    currency_code: string;
    rules: Record<
      string,
      string | { operator: "gte" | "gt" | "lte" | "lt" | "eq"; value: number }[]
    >;
  }[];
}[];

const isConditional = (p: Price) => (p.price_rules ?? []).some((r) => r.attribute === WAIVER_RULE);
/** The price's other rules (its region), as one comparable string. */
const scope = (p: Price) =>
  `${p.currency_code}|${(p.price_rules ?? [])
    .filter((r) => r.attribute !== WAIVER_RULE)
    .map((r) => `${r.attribute}=${r.value}`)
    .sort()
    .join("&")}`;

/** The prices of every home-delivery shipping option, one list per option. */
async function homeDeliveryPrices(container: MedusaContainer): Promise<Price[][]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: [
      "service_zone.fulfillment_set.type",
      "prices.id",
      "prices.price_set_id",
      "prices.currency_code",
      "prices.amount",
      "prices.price_rules.attribute",
      "prices.price_rules.operator",
      "prices.price_rules.value",
    ],
    filters: {},
  });
  return (
    data as {
      service_zone?: { fulfillment_set?: { type?: string } | null } | null;
      prices?: Price[];
    }[]
  )
    .filter((o) => o.service_zone?.fulfillment_set?.type === "shipping")
    .map((o) => o.prices ?? []);
}

/**
 * The amount from which home delivery is free, or null. An amount only when checkout really
 * waives every fee from it: each home-delivery option has, for each of its fees, a 0 price with
 * `item_total ≥ amount` in the same scope, and the amount is the same everywhere. Anything else
 * (no option, a fee without a waiver, two amounts, another kind of conditional price) is null, so
 * the shop never promises what checkout would not do.
 */
export async function readFreeDelivery(container: MedusaContainer): Promise<number | null> {
  const options = await homeDeliveryPrices(container);
  const amounts = new Set<number>();
  for (const prices of options) {
    const conditional = prices.filter(isConditional);
    const fees = prices.filter((p) => !isConditional(p));
    for (const p of conditional) {
      const rules = (p.price_rules ?? []).filter((r) => r.attribute === WAIVER_RULE);
      if (Number(p.amount) !== 0 || rules.length !== 1 || rules[0]!.operator !== "gte") return null;
      amounts.add(Number(rules[0]!.value));
    }
    const waived = new Set(conditional.map(scope));
    if (!fees.length || fees.some((fee) => !waived.has(scope(fee)))) return null;
  }
  const [amount] = amounts;
  return amounts.size === 1 && Number.isFinite(amount) && amount! > 0 ? amount! : null;
}

async function removeConditional(container: MedusaContainer): Promise<WaiverSnapshot> {
  const stale = (await homeDeliveryPrices(container)).flat().filter(isConditional);
  if (stale.length) await container.resolve(Modules.PRICING).removePrices(stale.map((p) => p.id));
  return stale.map((p) => ({
    priceSetId: p.price_set_id,
    prices: [
      {
        amount: Number(p.amount),
        currency_code: p.currency_code,
        rules: Object.fromEntries(
          (p.price_rules ?? []).map((r) => [
            r.attribute,
            r.attribute === WAIVER_RULE
              ? [{ operator: r.operator as "gte", value: Number(r.value) }]
              : r.value,
          ]),
        ),
      },
    ],
  }));
}

/**
 * Sets the amount (null = no free delivery): removes every `item_total` price from the
 * home-delivery options, then adds a waiver beside each fee. Returns what it removed, for
 * `restoreFreeDelivery`.
 */
export async function setFreeDelivery(
  container: MedusaContainer,
  freeOver: number | null,
): Promise<WaiverSnapshot> {
  const removed = await removeConditional(container);
  if (freeOver === null) return removed;
  const fees = (await homeDeliveryPrices(container)).flat();
  if (fees.length) {
    await container.resolve(Modules.PRICING).addPrices(
      fees.map((fee) => ({
        priceSetId: fee.price_set_id,
        prices: [
          {
            amount: 0,
            currency_code: fee.currency_code,
            rules: {
              ...Object.fromEntries((fee.price_rules ?? []).map((r) => [r.attribute, r.value])),
              [WAIVER_RULE]: [{ operator: "gte" as const, value: freeOver }],
            },
          },
        ],
      })),
    );
  }
  return removed;
}

/** Undo of `setFreeDelivery`: the conditional prices exactly as they were before it. */
export async function restoreFreeDelivery(container: MedusaContainer, snapshot: WaiverSnapshot) {
  await removeConditional(container);
  if (snapshot.length) await container.resolve(Modules.PRICING).addPrices(snapshot);
}
