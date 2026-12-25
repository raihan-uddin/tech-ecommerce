import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { BigNumberInput, MedusaContainer } from "@medusajs/framework/types";
import { BigNumber, ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { paymentFeeOf } from "./settings/schemas";

/**
 * Coupons on a cart (issue 912) are Medusa promotions with a code, made by staff in Medusa
 * admin → Promotions. Medusa's promotion module computes every discount; nothing here does.
 * This file only decides what the shopper is told when a code is not accepted, and keeps the
 * one way a code reaches a cart: POST /store/carts/:id/coupon (rate limited, one coupon per
 * cart, online-payment fee dropped first). The core promotion routes and `promo_codes` on the
 * cart create and update bodies are closed to shoppers, so the limit cannot be walked around.
 */

/**
 * The cart attribute a "minimum order" rule compares: the items before any discount. Not
 * `item_total`: that is the total after the coupon, so a coupon that takes a cart under its
 * own minimum would be removed by the next cart change.
 */
export const MIN_SPEND_ATTRIBUTE = "original_item_total";

export const ApplyCouponBody = z.object({ code: z.string().trim().min(1).max(64) }).strict();

export type CouponProblem =
  | "coupon_invalid"
  | "coupon_expired"
  | "coupon_min_spend"
  | "coupon_not_applicable"
  | "coupon_buy_get"
  | "coupon_quotation"
  | "coupon_login"
  | "coupon_already_applied";

const MESSAGES: Record<CouponProblem, string> = {
  coupon_invalid: "This coupon code is not valid.",
  coupon_expired: "This coupon has expired.",
  coupon_min_spend: "The cart is below this coupon's minimum order.",
  coupon_not_applicable: "This coupon cannot be used on this cart.",
  coupon_buy_get: "Not all products of this offer are in the cart.",
  coupon_quotation: "A coupon cannot be used on products from a quotation.",
  coupon_login: "This coupon is limited per customer. Log in to use it.",
  coupon_already_applied: "The cart already has a coupon. Remove it first.",
};

/** The 400 body for a refused code; `minimum` (taka) only with `coupon_min_spend`. */
export const couponProblem = (code: CouponProblem, minimum?: number) => ({
  type: "invalid_data",
  code,
  message: MESSAGES[code],
  ...(minimum !== undefined && { minimum }),
});

type Rule = { attribute?: string; operator?: string; values?: { value?: string }[] };

type Promotion = {
  id: string;
  code: string;
  type?: string;
  limit?: number | null;
  used?: number | null;
  status?: string;
  is_automatic?: boolean;
  campaign?: {
    starts_at?: string | Date | null;
    ends_at?: string | Date | null;
    budget?: { type?: string; attribute?: string | null } | null;
  } | null;
  application_method?: {
    target_type?: string;
    buy_rules_min_quantity?: number | null;
    apply_to_quantity?: number | null;
    buy_rules?: Rule[] | null;
    target_rules?: Rule[] | null;
  } | null;
  rules?: Rule[];
};

/**
 * The promotion a shopper means by `typed`: the exact code, else its upper-case form (staff
 * write codes in capitals; shoppers often don't).
 */
export async function findCoupon(
  container: MedusaContainer,
  typed: string,
): Promise<Promotion | null> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "promotion",
    fields: [
      "id",
      "code",
      "type",
      "limit",
      "used",
      "status",
      "is_automatic",
      "campaign.starts_at",
      "campaign.ends_at",
      "campaign.budget.type",
      "campaign.budget.attribute",
      "application_method.target_type",
      "application_method.buy_rules_min_quantity",
      "application_method.apply_to_quantity",
      "application_method.buy_rules.attribute",
      "application_method.buy_rules.operator",
      "application_method.buy_rules.values.value",
      "application_method.target_rules.attribute",
      "application_method.target_rules.operator",
      "application_method.target_rules.values.value",
      "rules.attribute",
      "rules.operator",
      "rules.values.value",
    ],
    filters: { code: [...new Set([typed, typed.toUpperCase()])] },
  });
  const found = data as unknown as Promotion[];
  return found.find((p) => p.code === typed) ?? found[0] ?? null;
}

/**
 * Why `promotion` cannot be tried at all, or null when Medusa should decide. A code that does
 * not exist, is a draft, is switched off, has not started or is not a coupon (automatic) gets
 * the same answer, so the answers say nothing about codes that are not live. Delivery
 * discounts are refused: checkout shows the delivery fee from the shop's settings.
 */
export function couponBlock(promotion: Promotion | null, now = new Date()): CouponProblem | null {
  if (!promotion || promotion.is_automatic || promotion.status !== "active") {
    return "coupon_invalid";
  }
  const { starts_at, ends_at } = promotion.campaign ?? {};
  if (starts_at && new Date(starts_at) > now) return "coupon_invalid";
  if (ends_at && new Date(ends_at) <= now) return "coupon_expired";
  if (promotion.application_method?.target_type === "shipping_methods") {
    return "coupon_not_applicable";
  }
  return null;
}

/**
 * A limit per customer (or per email) needs to know who is buying: Medusa stops with an error on a
 * cart without that value, and a guest gives an email at checkout only, after the coupon field.
 * A limit per customer counts per account: a guest with an email has a customer record too, but
 * another one than the account they may have.
 */
export function couponNeedsCustomer(
  promotion: Promotion,
  cart: { email?: string | null; customer?: { has_account?: boolean } | null },
): boolean {
  const { type, attribute } = promotion.campaign?.budget ?? {};
  if (type !== "use_by_attribute" && type !== "spend_by_attribute") return false;
  return !(attribute === "customer_id" ? cart.customer?.has_account : cart.email);
}

/** The promotion's minimum order in taka (its `original_item_total ≥ n` rule), or null. */
export function minimumSpend(promotion: Promotion): number | null {
  const rule = promotion.rules?.find(
    (r) => r.attribute === MIN_SPEND_ATTRIBUTE && (r.operator === "gte" || r.operator === "gt"),
  );
  const amount = Number(rule?.values?.[0]?.value);
  return rule && Number.isFinite(amount) && amount > 0 ? amount : null;
}

type CartLine = {
  metadata?: Record<string, unknown> | null;
  original_total?: BigNumberInput | null;
  quantity?: BigNumberInput | null;
  product?: Record<string, unknown> | null;
  is_discountable?: boolean | null;
};

/** Every value at `path` of a cart line, e.g. `product.categories.id`. */
const valuesAt = (line: CartLine, path: string): string[] =>
  path
    .split(".")
    .reduce<unknown[]>(
      (found, key) => found.flatMap((v) => (v as Record<string, unknown> | null)?.[key] ?? []),
      [line],
    )
    .map(String);

/** Whether a line meets a promotion's product conditions, compared as Medusa does. */
const meets = (line: CartLine, rules: Rule[]) =>
  rules.every((rule) => {
    const wanted = (rule.values ?? []).map((v) => v.value);
    const has = valuesAt(line, (rule.attribute ?? "").replace(/^items\./, ""));
    if (rule.operator === "ne") return has.every((v) => !wanted.includes(v));
    if (rule.operator === "eq") return has.length > 0 && has.every((v) => wanted.includes(v));
    return has.some((v) => wanted.includes(v));
  });

/**
 * A "Buy X Get Y" code whose products are not all in the cart (issue 2051): Medusa never adds the
 * free product itself. Not said when something else can be the reason (used up, or a condition
 * such as a customer group): adding a product would not help then.
 */
function buyGetIncomplete(promotion: Promotion, items: CartLine[]): boolean {
  const { type, limit, used, rules, campaign, application_method: method } = promotion;
  if (type !== "buyget" || !method || campaign?.budget) return false;
  if (limit != null && (used ?? 0) >= limit) return false;
  if (rules?.some((r) => r.attribute !== MIN_SPEND_ATTRIBUTE)) return false;
  const count = (...sets: (Rule[] | null | undefined)[]) =>
    items
      .filter((i) => sets.some((set) => meets(i, set ?? [])))
      .reduce((n, i) => n + new BigNumber(i.quantity ?? 0).numeric, 0);
  const buy = method.buy_rules_min_quantity ?? 0;
  const get = method.apply_to_quantity ?? 0;
  // One piece cannot be both the bought and the free one.
  return (
    count(method.buy_rules) < buy ||
    count(method.target_rules) < get ||
    count(method.buy_rules, method.target_rules) < buy + get
  );
}

/**
 * Why Medusa left `promotion` off the cart (it computes the rules; it does not say which one
 * failed): the products of an accepted quotation when the cart has nothing else that a promotion
 * can lower (issue 2054), the minimum order when the cart's items are under it, products a
 * "Buy X Get Y" offer still needs, else "not for this cart"
 * (other rules, products it does not cover, or its usage limit is reached).
 */
export function couponRefusal(
  promotion: Promotion,
  items: CartLine[],
): { problem: CouponProblem; minimum?: number } {
  const minimum = minimumSpend(promotion);
  // The items as the rule sees them; the online-payment fee line is gone by now, and never counts.
  const products = items.filter((i) => !paymentFeeOf(i));
  if (
    products.some((i) => i.metadata?.quotation_accept) &&
    products.every((i) => i.is_discountable === false)
  ) {
    return { problem: "coupon_quotation" };
  }
  const itemsTotal = products.reduce((n, i) => n + new BigNumber(i.original_total ?? 0).numeric, 0);
  if (minimum !== null && itemsTotal < minimum) return { problem: "coupon_min_spend", minimum };
  return {
    problem: buyGetIncomplete(promotion, products) ? "coupon_buy_get" : "coupon_not_applicable",
  };
}

/**
 * Store middleware on POST /store/carts and /store/carts/:id: `promo_codes` is dropped from
 * the body, so a code only ever reaches a cart through the coupon route.
 */
export function dropPromoCodes(req: MedusaRequest, _res: MedusaResponse, next: MedusaNextFunction) {
  for (const body of [req.body, (req as { validatedBody?: unknown }).validatedBody]) {
    if (body && typeof body === "object") delete (body as { promo_codes?: unknown }).promo_codes;
  }
  next();
}

/** Store middleware on /store/carts/:id/promotions: closed, the coupon route is the only way. */
export function coreCartPromotionsClosed(_req: MedusaRequest, res: MedusaResponse) {
  res.status(404).json({ type: "not_found", message: "Use /store/carts/:id/coupon" });
}
