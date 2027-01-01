import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  MedusaError,
  pickValueFromObject,
  QueryContext,
} from "@medusajs/framework/utils";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import { minimumSpend } from "./coupon";
import { listDealPrices } from "./flash-deal";
import { belowMinMargin, lowestAllowedPrice } from "./pricing-guard";
import { quantityLevels } from "./quantity-prices";
import { pricingContext } from "./search/documents";

/**
 * Margin check (issue 352): which published products a promotion or a price list sells below cost
 * plus the shop's minimum margin (`pricing.min_margin_pct`). The answer lets a reader work out
 * cost prices, so only roles with `cost.view` may get it. Each promotion is checked on its own.
 */
export type MarginCheck = {
  /** Why this kind of promotion is not checked at all, else null. */
  unchecked: "delivery" | "buyget" | "rule" | null;
  products_checked: number;
  /** Products it takes below the limit, from at least cost to below cost, or to nothing. */
  products_below: number;
  /** Other products that are below the limit without this promotion too. */
  products_already_below: number;
  /** Covered products with a variant that has no cost price: nothing to compare. */
  products_not_checked: number;
  /**
   * At most WORST_LINES lines: of `products_below` first, then of the others, each worst first.
   * Amounts are per unit.
   */
  worst: {
    product_id: string;
    title: string;
    quantity: number;
    price: number;
    lowest_price: number;
  }[];
  /** There are more lines than `worst` holds. */
  worst_cut: boolean;
};
export const WORST_LINES = 50;

type Rule = { attribute?: string; operator?: string | null; values?: unknown };
export type Method = {
  type?: string | null;
  value?: unknown;
  target_type?: string | null;
  allocation?: string | null;
  max_quantity?: unknown;
  target_rules?: Rule[] | null;
};
export type MarginPromotion = {
  type?: string | null;
  rules?: Rule[] | null;
  application_method?: Method | null;
};

/** `n` up to the next taka, as our patch of Medusa's promotion module does (issue 2046). */
const upToTaka = (n: number) => Math.ceil(Number(n.toFixed(6)));

/**
 * The most this method takes off a line of `quantity` units at `amount` each.
 * - A percentage, or a fixed amount per unit, reaches at most `max_quantity` units.
 * - A fixed amount for the whole order is divided over its lines by their price. It weighs most in
 *   an order that only just reaches the minimum.
 * - A fixed amount for chosen products can fall on one line in full: other products may have
 *   brought the order to its minimum.
 */
export function mostOff(
  { quantity, amount }: { quantity: number; amount: number },
  method: Method,
  minimumOrder: number,
): number {
  const line = quantity * amount;
  const value = Number(method.value);
  const across = (method.allocation ?? "across") === "across";
  const units = across ? quantity : Math.min(quantity, Number(method.max_quantity) || quantity);
  let off: number;
  if (method.type === "percentage") off = (units * amount * value) / 100;
  else if (!across) off = units * value;
  else if (method.target_rules?.length) off = value;
  else off = (value * line) / Math.max(line, minimumOrder);
  return Math.min(line, upToTaka(off));
}

/** What a rule on products can look at (Medusa's own list), read from the product. */
const PRODUCT_RULES = [
  "items.product.id",
  "items.product.categories.id",
  "items.product.collection_id",
  "items.product.type_id",
  "items.product.tags.id",
];

/** A rule's values: strings in a request, rows with a `value` from the database. */
const ruleValues = (rule: Rule): string[] =>
  [rule.values ?? []].flat().map((v) => String((v as { value?: unknown })?.value ?? v));

/** Whether the promotion covers this product, as Medusa's promotion module decides it. */
export function coversProduct(rules: Rule[] | null | undefined, product: object): boolean {
  return (rules ?? []).every((rule) => {
    const wanted = new Set(ruleValues(rule));
    const found = [
      pickValueFromObject(rule.attribute!.replace("items.", ""), { product }) ?? [],
    ].flat();
    if (rule.operator === "ne") return found.every((v) => !wanted.has(`${v}`));
    if (!found.length) return false;
    return rule.operator === "eq"
      ? found.every((v) => wanted.has(`${v}`))
      : found.some((v) => wanted.has(`${v}`));
  });
}

type Product = {
  id: string;
  title: string;
  discountable?: boolean;
  variants?: {
    id: string;
    calculated_price?: { calculated_amount?: number | null } | null;
  }[];
};
/**
 * A line a customer can buy: per unit `amount` before, and `off` the whole line. A price list has no
 * `off`: its price is the one that is checked. `runningOff`: what the version now running takes off.
 */
type Line = {
  variant_id: string;
  quantity: number;
  amount: number;
  off?: number;
  runningOff?: number;
};

export async function minMarginPct(container: MedusaContainer): Promise<number> {
  const pricing = (await container
    .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
    .getSetting("pricing")) as { min_margin_pct?: number } | null;
  return pricing?.min_margin_pct ?? 0;
}

/** Compares the lines with the cost prices. Products without any line are left out. */
async function compare(
  container: MedusaContainer,
  products: Product[],
  lines: Line[],
): Promise<MarginCheck> {
  const ids = [...new Set(lines.map((l) => l.variant_id))];
  const [minimum, costs] = await Promise.all([
    minMarginPct(container),
    container
      .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
      .listVariantCosts({ variant_id: ids }, { take: null }),
  ]);
  const costOf = new Map(costs.map((c) => [c.variant_id, Number(c.cost_amount)]));
  const productOf = new Map(products.flatMap((p) => (p.variants ?? []).map((v) => [v.id, p])));
  const checked = new Set<string>();
  const notChecked = new Set<string>();
  const caused = new Set<string>();
  const already = new Set<string>();
  const below: MarginCheck["worst"] = [];
  for (const { variant_id, quantity, amount, off, runningOff } of lines) {
    const product = productOf.get(variant_id);
    if (!product) continue; // not published
    const cost = costOf.get(variant_id) ?? 0;
    if (cost <= 0) {
      notChecked.add(product.id);
      continue;
    }
    checked.add(product.id);
    const before = quantity * amount;
    const paid = before - (off ?? 0);
    const lineCost = quantity * cost;
    if (paid > 0 && !belowMinMargin(paid, lineCost, minimum)) continue;
    const wasBelow = off !== undefined && paid > 0 && belowMinMargin(before, lineCost, minimum);
    if (wasBelow && !(before >= lineCost && paid < lineCost)) already.add(product.id);
    else if (runningOff !== undefined && off! <= runningOff)
      continue; // no lower than it sells now
    else caused.add(product.id);
    below.push({
      product_id: product.id,
      title: product.title,
      quantity,
      price: Math.floor(paid / quantity),
      lowest_price: lowestAllowedPrice(cost, minimum),
    });
  }
  below.sort(
    (a, b) =>
      Number(caused.has(b.product_id)) - Number(caused.has(a.product_id)) ||
      a.price / a.lowest_price - b.price / b.lowest_price,
  );
  return {
    unchecked: null,
    products_checked: checked.size,
    products_below: caused.size,
    products_already_below: [...already].filter((id) => !caused.has(id)).length,
    products_not_checked: notChecked.size,
    worst: below.slice(0, WORST_LINES),
    worst_cut: below.length > WORST_LINES,
  };
}

/** Read in pages, so that the process answers other requests in between (issue 1582). */
const PAGE = 100;

async function publishedProducts(
  container: MedusaContainer,
  fields: string[],
  pricing?: { currency_code: string; region_id?: string },
): Promise<Product[]> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const products: Product[] = [];
  for (let skip = 0; ; skip += PAGE) {
    const { data } = await query.graph({
      entity: "product",
      fields: ["id", "title", "variants.id", ...fields],
      filters: { status: "published" },
      pagination: { skip, take: PAGE, order: { id: "ASC" } },
      ...(pricing && { context: { variants: { calculated_price: QueryContext(pricing) } } }),
    });
    products.push(...(data as Product[]));
    if (data.length < PAGE) return products;
  }
}

const notCompared = (why: MarginCheck["unchecked"]): MarginCheck => ({
  unchecked: why,
  products_checked: 0,
  products_below: 0,
  products_already_below: 0,
  products_not_checked: 0,
  worst: [],
  worst_cut: false,
});

/** Why this kind of promotion cannot be checked, else null. */
function whyUnchecked({ type, application_method: method }: MarginPromotion) {
  if (type === "buyget") return "buyget";
  if (method?.target_type === "shipping_methods") return "delivery";
  const readable = (r: Rule) =>
    PRODUCT_RULES.includes(r.attribute ?? "") && ["eq", "in", "ne"].includes(r.operator!);
  return (method?.target_rules ?? []).every(readable) ? null : "rule";
}

/** What the promotion takes off a line of this product. */
function discountOf(promotion: MarginPromotion, everythingDiscountable: boolean) {
  const method = promotion.application_method ?? {};
  const rules = (promotion.rules ?? []).map((r) => ({
    ...r,
    values: ruleValues(r).map((value) => ({ value })),
  }));
  // Other products can bring an order to its minimum without taking a share of the discount.
  const minimumOrder = everythingDiscountable ? (minimumSpend({ rules } as never) ?? 0) : 0;
  return (product: Product, line: { quantity: number; amount: number }) =>
    coversProduct(method.target_rules, product) ? mostOff(line, method, minimumOrder) : 0;
}

/**
 * The check of a promotion, saved or as a request would make it. Today's prices. With `running`, the
 * version customers get now, only products that would get a lower price than now count as below.
 */
export async function checkPromotion(
  container: MedusaContainer,
  promotion: MarginPromotion,
  running?: MarginPromotion,
): Promise<MarginCheck> {
  const why = whyUnchecked(promotion);
  if (why) return notCompared(why);
  const pricing = await pricingContext(container);
  if (!pricing) return notCompared(null); // no currency: nothing has a price
  const published = await publishedProducts(
    container,
    [
      "discountable",
      "type_id",
      "collection_id",
      "tags.id",
      "categories.id",
      "variants.calculated_price.calculated_amount",
    ],
    pricing,
  );
  // Medusa never discounts a product with "Discountable" switched off.
  const discountable = published.filter((p) => p.discountable !== false);
  const products = discountable.filter((p) =>
    coversProduct(promotion.application_method?.target_rules, p),
  );
  const everythingDiscountable = discountable.length === published.length;
  const off = discountOf(promotion, everythingDiscountable);
  const runningOff =
    running && !whyUnchecked(running) ? discountOf(running, everythingDiscountable) : undefined;
  const variants = products.flatMap((p) => p.variants ?? []);
  const levels = await quantityLevels(
    container,
    variants.map((v) => v.id),
    pricing,
  );
  const linesOf = (product: Product, v: NonNullable<Product["variants"]>[number]): Line[] => {
    const single = Number(v.calculated_price?.calculated_amount ?? 0);
    const prices = levels.get(v.id) ?? [{ min_quantity: 1, amount: single }];
    return prices
      .filter((p) => p.amount > 0) // no price: not for sale
      .map(({ min_quantity: quantity, amount }) => ({
        variant_id: v.id,
        quantity,
        amount,
        off: off(product, { quantity, amount }),
        runningOff: runningOff?.(product, { quantity, amount }),
      }));
  };
  const lines = products.flatMap((p) => (p.variants ?? []).flatMap((v) => linesOf(p, v)));
  return compare(container, products, lines);
}

const PROMOTION_FIELDS = [
  "id",
  "code",
  "type",
  "status",
  "is_automatic",
  "rules.*",
  "rules.values.*",
  "application_method.*",
  "application_method.target_rules.*",
  "application_method.target_rules.values.*",
];
export type SavedPromotion = MarginPromotion & {
  id: string;
  code: string;
  status: string;
  is_automatic?: boolean | null;
};

export async function savedPromotion(
  container: MedusaContainer,
  id: string,
): Promise<SavedPromotion> {
  const { data } = await container
    .resolve(ContainerRegistrationKeys.QUERY)
    .graph({ entity: "promotion", fields: PROMOTION_FIELDS, filters: { id } });
  if (!data[0]) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Promotion not found");
  return data[0] as unknown as SavedPromotion;
}

/** The check of a price list, at the prices in the list whether it runs now or not. */
export async function checkPriceList(container: MedusaContainer, id: string): Promise<MarginCheck> {
  const pricing = await pricingContext(container);
  const [products, prices] = await Promise.all([
    publishedProducts(container, []),
    listDealPrices(container, id),
  ]);
  const lines = prices
    .filter((p) => p.currency_code === pricing?.currency_code)
    .map((p) => ({
      variant_id: p.variant_id,
      quantity: p.min_quantity ?? 1,
      amount: p.amount,
    }));
  return compare(container, products, lines);
}
