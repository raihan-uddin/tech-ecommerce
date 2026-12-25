import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { couponBlock, MIN_SPEND_ATTRIBUTE, minimumSpend } from "./coupon";

/**
 * The coupon codes the offers hub may show (issue 243): real Medusa promotions with a code that
 * a shopper can use now, and only those staff published on purpose: the promotion's metadata
 * `show_on_offers: true` (admin: the "Offers page" switch on the promotion). Off by default, so
 * a private code (one customer, staff, a partner) never goes public by accident. Codes with any condition other than the minimum order (a customer
 * group, a currency …) are private by nature and never listed. Only the fields the coupon card
 * needs leave the backend.
 */

export type PublicCoupon = {
  code: string;
  /** `fixed` = taka off, `percentage` = percent off. */
  type: "fixed" | "percentage";
  value: number;
  /** Only some products (the promotion has product conditions): the card says so. */
  selected_products: boolean;
  /** Minimum order in taka (its `original_item_total ≥ n` rule), or null. */
  minimum: number | null;
  /** ISO end (the promotion's campaign end), or null when open-ended. */
  ends_at: string | null;
};

type Rule = { attribute?: string; operator?: string; values?: { value?: string }[] };
export type PromotionRow = {
  id: string;
  code: string;
  status?: string;
  is_automatic?: boolean;
  /** Uses for everybody together ("Usage Limit" in the admin), and how many are gone. */
  limit?: number | null;
  used?: number | null;
  metadata?: Record<string, unknown> | null;
  campaign?: {
    starts_at?: string | Date | null;
    ends_at?: string | Date | null;
    budget?: {
      type?: string;
      attribute?: string | null;
      limit?: number | null;
      used?: number | null;
    } | null;
  } | null;
  application_method?: {
    type?: string;
    value?: number | string | null;
    target_type?: string;
    currency_code?: string | null;
    target_rules?: Rule[] | null;
  } | null;
  rules?: Rule[];
};

/** The card for `p`, or null when it must not be shown (rules in the file comment). */
export function publicCoupon(p: PromotionRow, now: Date, currency: string): PublicCoupon | null {
  if (!p.code || couponBlock(p, now) !== null) return null;
  if (p.metadata?.show_on_offers !== true) return null;
  // Any condition but the minimum order limits who can use it: not a public code.
  if ((p.rules ?? []).some((r) => r.attribute !== MIN_SPEND_ATTRIBUTE)) return null;
  const budget = p.campaign?.budget;
  if (p.limit != null && (p.used ?? 0) >= p.limit) return null;
  // A limit per customer: `used` counts everybody together, so it says nothing about this shopper.
  const perCustomer = budget?.type?.endsWith("_by_attribute");
  if (!perCustomer && budget?.limit != null && (budget.used ?? 0) >= budget.limit) return null;
  const m = p.application_method;
  const value = Number(m?.value);
  if (!m || !(value > 0)) return null;
  if (m.type === "fixed") {
    if (m.currency_code && m.currency_code.toLowerCase() !== currency) return null;
  } else if (m.type !== "percentage" || value > 100) return null;
  const end = p.campaign?.ends_at;
  return {
    code: p.code,
    type: m.type,
    value,
    selected_products: m.target_type === "items" && (m.target_rules ?? []).length > 0,
    minimum: minimumSpend(p),
    ends_at: end ? new Date(end).toISOString() : null,
  };
}

/** Every public coupon, the one ending first first (open-ended last), then by code. */
export async function listPublicCoupons(
  container: MedusaContainer,
  currency: string,
  now = new Date(),
): Promise<PublicCoupon[]> {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "promotion",
    fields: [
      "id",
      "code",
      "status",
      "is_automatic",
      "limit",
      "used",
      "metadata",
      "campaign.starts_at",
      "campaign.ends_at",
      "campaign.budget.type",
      "campaign.budget.limit",
      "campaign.budget.used",
      "application_method.type",
      "application_method.value",
      "application_method.target_type",
      "application_method.currency_code",
      "application_method.target_rules.attribute",
      "rules.attribute",
      "rules.operator",
      "rules.values.value",
    ],
    filters: { is_automatic: false },
  });
  const end = (c: PublicCoupon) => (c.ends_at ? Date.parse(c.ends_at) : Infinity);
  return (data as unknown as PromotionRow[])
    .flatMap((p) => publicCoupon(p, now, currency) ?? [])
    .sort((a, b) => end(a) - end(b) || a.code.localeCompare(b.code));
}
