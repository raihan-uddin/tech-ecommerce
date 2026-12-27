import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  QueryContext,
  ShippingOptionPriceType,
} from "@medusajs/framework/utils";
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

export const NO_DELIVERY_PRICE =
  "Not saved: without a price, customers cannot order with this delivery option. Enter a price in at least one box. For free delivery, enter 0. / " +
  "সেভ হয়নি: দাম না থাকলে গ্রাহক এই ডেলিভারি অপশন দিয়ে অর্ডার করতে পারবেন না। অন্তত একটি ঘরে দাম লিখুন। ফ্রি ডেলিভারির জন্য 0 লিখুন।";

export const NEGATIVE_DELIVERY_PRICE =
  "Not saved: a delivery price cannot be less than 0. For free delivery, enter 0. / " +
  "সেভ হয়নি: ডেলিভারির দাম 0-এর কম হতে পারে না। ফ্রি ডেলিভারির জন্য 0 লিখুন।";

type PriceInput = {
  id?: string;
  amount?: unknown;
  currency_code?: string;
  region_id?: string;
  rules?: unknown[];
} | null;
type StoredPrice = {
  id: string;
  currency_code: string;
  price_rules?: { attribute: string }[] | null;
};

const isTaka = (code: string) => code.toLowerCase() === CURRENCY;

/**
 * A price for every cart in taka: a "free delivery from" price alone leaves smaller carts without.
 * Medusa replaces a price's rules by what is sent with its currency or region. Sent with only its
 * id and amount, the price keeps its rules, so they are read from the `stored` one.
 */
function isBasePrice(p: PriceInput, stored: StoredPrice[]) {
  if (typeof p?.amount !== "number" || p.rules?.length) return false;
  if (p.region_id) return true;
  if (p.currency_code) return isTaka(p.currency_code);
  const kept = stored.find(({ id }) => id === p.id);
  return (
    !!kept &&
    isTaka(kept.currency_code) &&
    (kept.price_rules ?? []).every((r) => r.attribute === "region_id")
  );
}

async function storedPrices(container: MedusaContainer, id: string): Promise<StoredPrice[]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "shipping_option",
    fields: ["prices.id", "prices.currency_code", "prices.price_rules.attribute"],
    filters: { id },
  });
  return (data as unknown as { prices?: StoredPrice[] }[])[0]?.prices ?? [];
}

/**
 * `POST /admin/shipping-options` and `…/:id`, Medusa's own screens and the API (issue 2136): a flat
 * option is not saved without a price, nor with one below 0. 0 is a price. A save that leaves the
 * prices out keeps them.
 */
export async function requireDeliveryPrice(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = (req.body ?? {}) as { prices?: unknown; price_type?: string };
  const { id } = req.params;
  const refuse = (message: string) => {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, message);
  };
  let saved: { price_type: string } | undefined;
  if (id) {
    [saved] = await req.scope
      .resolve(Modules.FULFILLMENT)
      .listShippingOptions({ id }, { select: ["id", "price_type"], take: 1 });
    if (!saved) return next(); // Medusa refuses an unknown option itself
  }
  if ((body.price_type ?? saved?.price_type) !== ShippingOptionPriceType.FLAT) return next();
  if (body.prices === undefined) {
    // Was calculated by the courier until now, so it has none. A new option: Medusa's own check.
    if (saved && saved.price_type !== ShippingOptionPriceType.FLAT) refuse(NO_DELIVERY_PRICE);
  } else if (Array.isArray(body.prices)) {
    const prices = body.prices as PriceInput[];
    if (prices.some((p) => typeof p?.amount === "number" && p.amount < 0)) {
      refuse(NEGATIVE_DELIVERY_PRICE);
    }
    const stored = id && prices.some((p) => p?.id) ? await storedPrices(req.scope, id) : [];
    if (!prices.some((p) => isBasePrice(p, stored))) refuse(NO_DELIVERY_PRICE);
  }
  next();
}
