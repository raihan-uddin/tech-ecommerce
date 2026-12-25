import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, QueryContext } from "@medusajs/framework/utils";
import { pricingContext } from "./search/documents";
import { CURRENCY } from "./seed-store";

// What the shop's shipping options cost. The admin has two columns per option: "Price BDT" (a price
// without a rule) and "Price Bangladesh" (a price for the region).

export type DeliveryPrice = {
  id: string;
  /** The option's type, `delivery-dhaka` …; null when it has none. */
  code: string | null;
  /** "shipping" (home delivery) or "pickup". */
  kind: string | null;
  /** Whole taka, 0 = free. null = no price: Medusa still lists the option, but cannot charge it. */
  amount: number | null;
};

/**
 * What checkout charges for each shipping option: Medusa's own calculation in the shop's region (the
 * region's price first, else the plain one). `itemTotal`: for a cart of that many taka, so with free
 * delivery (issue 964); without it, the fee before any free delivery. Everything that states a
 * delivery charge outside a cart reads this.
 */
export async function deliveryPrices(
  container: MedusaContainer,
  itemTotal?: number,
): Promise<DeliveryPrice[]> {
  const pricing = await pricingContext(container);
  if (!pricing) return [];
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: ["id", "type.code", "service_zone.fulfillment_set.type", "calculated_price.*"],
    context: {
      calculated_price: QueryContext({
        ...pricing,
        ...(itemTotal !== undefined && { item_total: itemTotal }),
      }),
    },
  });
  return (
    data as unknown as {
      id: string;
      type?: { code?: string } | null;
      service_zone?: { fulfillment_set?: { type?: string } | null } | null;
      calculated_price?: { calculated_amount?: unknown } | null;
    }[]
  ).map((o) => {
    const amount = o.calculated_price?.calculated_amount;
    return {
      id: o.id,
      code: o.type?.code ?? null,
      kind: o.service_zone?.fulfillment_set?.type ?? null,
      amount: amount === null || amount === undefined ? null : Number(amount),
    };
  });
}

/** Options whose two admin columns differ: `plain` is "Price BDT", `region` what checkout charges. */
export type UnequalPrice = { id: string; name: string; plain: number; region: number };

export async function unequalDeliveryPrices(container: MedusaContainer): Promise<UnequalPrice[]> {
  const regionId = (await pricingContext(container))?.region_id;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: [
      "id",
      "name",
      "prices.amount",
      "prices.currency_code",
      "prices.price_rules.attribute",
      "prices.price_rules.value",
    ],
  });
  return (
    data as unknown as {
      id: string;
      name: string;
      prices?: {
        amount: unknown;
        currency_code: string;
        price_rules?: { attribute: string; value: string }[] | null;
      }[];
    }[]
  ).flatMap(({ id, name, prices = [] }) => {
    const taka = prices.filter((p) => p.currency_code === CURRENCY);
    const plain = taka.find((p) => !p.price_rules?.length);
    const region = taka.find(
      ({ price_rules: r }) =>
        r?.length === 1 && r[0]!.attribute === "region_id" && r[0]!.value === regionId,
    );
    return plain && region && Number(plain.amount) !== Number(region.amount)
      ? [{ id, name, plain: Number(plain.amount), region: Number(region.amount) }]
      : [];
  });
}
