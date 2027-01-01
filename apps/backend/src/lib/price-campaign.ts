import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import { soldOutPrices, type FlashList } from "./flash-deal";
import { belowMinMargin } from "./pricing-guard";
import { loadShopPrices } from "./shop-price";

/**
 * Sale campaigns (issue 2391): one sale price list filled from a scope with one discount, e.g.
 * "10% off every Hikvision camera". No table of its own: the scope and the discount are kept in the
 * list's metadata (`price_campaign`), the prices are the list's prices.
 *
 * Which products: published ones in any of `brand_ids` **and** in any of `category_ids` (a
 * category counts with its subcategories at any depth), plus every one of `product_ids`. A scope
 * without brands and categories is the hand-picked products only.
 *
 * Each variant gets its price customers pay now (the cash price rule, lib/shop-price.ts) minus the
 * discount, in whole taka. Left out, and listed in `skipped`:
 * - `call_for_price`: the cart refuses those variants anyway;
 * - `no_price`: nothing to take a discount from;
 * - `too_big`: the discount leaves nothing to pay;
 * - `sold_out`: its flash-deal quantity was reached, so its prices are out of the list on purpose
 *   (they go to its kept copy instead, see `held`);
 * - `below_margin`: below cost plus the shop's minimum margin; the Owner can include them with a
 *   reason (the rule of promotions, issue 352).
 * A product counts as included when at least one variant is.
 */
/**
 * The list's metadata key of the campaign (scope, discount, below-margin choice). Returned only to
 * roles that can use campaigns: it is in rbac/guard.ts COST_FIELDS.
 */
export const CAMPAIGN_KEY = "price_campaign";
export const MAX_SCOPE_IDS = 2_000;
/** Included lines in the preview. The counts cover all of them. */
export const PREVIEW_LINES = 50;

const ids = z.array(z.string().min(1).max(100)).max(MAX_SCOPE_IDS).default([]);

const scopeShape = z.object({
  brand_ids: ids,
  category_ids: ids,
  product_ids: ids,
  type: z.enum(["percentage", "amount"]),
  value: z.number().int().min(1),
});

type ScopeLike = Pick<
  z.infer<typeof scopeShape>,
  "brand_ids" | "category_ids" | "product_ids" | "type" | "value"
>;
const scopeChecks = <T extends z.ZodType<ScopeLike>>(schema: T) =>
  schema
    .refine((s) => s.type !== "percentage" || s.value <= 90, {
      message: "A percentage discount is at most 90%.",
      path: ["value"],
    })
    .refine((s) => s.brand_ids.length + s.category_ids.length + s.product_ids.length > 0, {
      message: "Choose at least one brand, category or product.",
      path: ["product_ids"],
    });

export const CampaignScope = scopeChecks(scopeShape.strict());
/** The preview's body: a scope, and (Owner only, rbac/route-table.ts) products below the margin. */
export const CampaignPreview = scopeChecks(
  scopeShape.extend({ include_below_margin: z.boolean().optional() }).strict(),
);
export type CampaignScope = z.infer<typeof CampaignScope>;

export type Skip = "call_for_price" | "no_price" | "too_big" | "sold_out" | "below_margin";

export type CampaignLine = {
  product_id: string;
  variant_id: string;
  title: string;
  price: number;
  sale: number;
  /** No cost price: the margin could not be checked. */
  no_cost: boolean;
};

export type CampaignPlan = {
  /** Variants that get a sale price. */
  lines: CampaignLine[];
  /**
   * Variants of sold-out flash-deal products that would get a sale price: not in the list now,
   * but their kept copy (`flash_sold_out`) gets these prices, so putting them back (a higher
   * quantity, a cancelled order) brings the new discount, not the old one.
   */
  held: CampaignLine[];
  /** Products left out (no variant included), by the reason of their first variant. */
  skipped: { product_id: string; title: string; reason: Skip }[];
  /** Lowest margin in % among included variants with a cost price, or null. */
  lowest_margin_pct: number | null;
};

type Variant = { id: string; product_id: string; title: string };

/** The published products and their variants in the scope, one query. */
async function scopeVariants(container: MedusaContainer, scope: CampaignScope) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
  const filtered = scope.brand_ids.length + scope.category_ids.length > 0;
  const { rows } = (await pg.raw(
    `select pv.id, pv.product_id, p.title
       from product p
       join product_variant pv on pv.product_id = p.id and pv.deleted_at is null
      where p.deleted_at is null and p.status = 'published'
        and (p.id = any(?::text[])
             or (?::boolean
                 and (cardinality(?::text[]) = 0 or exists (
                       select 1 from product_product_brand_brand l
                        where l.product_id = p.id and l.deleted_at is null
                          and l.brand_id = any(?::text[])))
                 and (cardinality(?::text[]) = 0 or exists (
                       select 1 from product_category_product pc
                         join product_category c on c.id = pc.product_category_id
                        where pc.product_id = p.id and c.deleted_at is null
                          and string_to_array(coalesce(nullif(c.mpath, ''), c.id), '.')
                              && ?::text[]))))
      order by p.title, p.id, pv.id`,
    [
      scope.product_ids,
      filtered,
      scope.brand_ids,
      scope.brand_ids,
      scope.category_ids,
      scope.category_ids,
    ],
  )) as { rows: Variant[] };
  return rows;
}

/** The sale price of `price` with the discount, whole taka. */
export function salePrice(price: number, scope: Pick<CampaignScope, "type" | "value">): number {
  return Math.round(
    scope.type === "percentage" ? (price * (100 - scope.value)) / 100 : price - scope.value,
  );
}

const marginPct = (sale: number, cost: number) => Math.round(((sale - cost) / sale) * 1000) / 10;

/**
 * The prices the list would get. `includeBelowMargin`: the Owner's override. `list`: the price list
 * being filled, if it exists (its sold-out flash-deal products stay out).
 */
export async function planCampaign(
  container: MedusaContainer,
  scope: CampaignScope,
  { includeBelowMargin = false, list }: { includeBelowMargin?: boolean; list?: FlashList } = {},
): Promise<CampaignPlan> {
  const variants = await scopeVariants(container, scope);
  const variantIds = variants.map((v) => v.id);
  const extras = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
  const [paid, infos, costs, settings] = await Promise.all([
    loadShopPrices(container),
    variantIds.length
      ? extras.listVariantPriceInfos(
          { variant_id: variantIds, call_for_price: true },
          { select: ["variant_id"], take: null },
        )
      : [],
    variantIds.length
      ? extras.listVariantCosts(
          { variant_id: variantIds },
          { select: ["variant_id", "cost_amount"], take: null },
        )
      : [],
    container
      .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
      .getSetting("pricing") as Promise<{ min_margin_pct?: number } | null>,
  ]);
  const callForPrice = new Set(infos.map((i) => i.variant_id));
  const costOf = new Map(costs.map((c) => [c.variant_id, Number(c.cost_amount)]));
  const soldOut = new Set(Object.keys(soldOutPrices(list?.metadata)));
  const minimum = settings?.min_margin_pct ?? 0;

  const lines: CampaignLine[] = [];
  const held: CampaignLine[] = [];
  const firstSkip = new Map<string, { title: string; reason: Skip }>();
  let lowest: number | null = null;
  for (const v of variants) {
    // What customers pay: "Price Bangladesh" when set, else "Price BDT".
    const price = paid.get(v.id)?.paid ?? null;
    const cost = costOf.get(v.id) ?? 0;
    const sale = price === null ? 0 : salePrice(price, scope);
    const reason: Skip | null = callForPrice.has(v.id)
      ? "call_for_price"
      : price === null || price <= 0
        ? "no_price"
        : sale <= 0
          ? "too_big"
          : cost > 0 && belowMinMargin(sale, cost, minimum) && !includeBelowMargin
            ? "below_margin"
            : null;
    if (reason) {
      if (!firstSkip.has(v.product_id)) firstSkip.set(v.product_id, { title: v.title, reason });
      continue;
    }
    const line = {
      product_id: v.product_id,
      variant_id: v.id,
      title: v.title,
      price: price!,
      sale,
      no_cost: cost <= 0,
    };
    if (soldOut.has(v.product_id)) {
      held.push(line);
      continue;
    }
    lines.push(line);
    if (cost > 0) lowest = Math.min(lowest ?? Infinity, marginPct(sale, cost));
  }
  for (const h of held) firstSkip.set(h.product_id, { title: h.title, reason: "sold_out" });
  const included = new Set(lines.map((l) => l.product_id));
  const skipped = [...firstSkip]
    .filter(([id]) => !included.has(id))
    .map(([product_id, s]) => ({ product_id, ...s }));
  return { lines, held, skipped, lowest_margin_pct: lowest };
}

/**
 * The answer of the preview and the save. Margins and the names of products below the margin only
 * for a role with `cost.view`; everybody else gets the counts.
 */
export function campaignAnswer(plan: CampaignPlan, seesCost: boolean) {
  const count = (reason: Skip) => plan.skipped.filter((s) => s.reason === reason).length;
  const products = new Set(plan.lines.map((l) => l.product_id)).size;
  return {
    products,
    variants: plan.lines.length,
    lines: plan.lines
      .slice(0, PREVIEW_LINES)
      .map(({ product_id, variant_id, title, price, sale }) => ({
        product_id,
        variant_id,
        title,
        price,
        sale,
      })),
    lines_cut: plan.lines.length > PREVIEW_LINES,
    skipped: {
      call_for_price: count("call_for_price"),
      no_price: count("no_price"),
      too_big: count("too_big"),
      sold_out: count("sold_out"),
      below_margin: count("below_margin"),
    },
    ...(seesCost && {
      below_margin_products: plan.skipped
        .filter((s) => s.reason === "below_margin")
        .slice(0, PREVIEW_LINES)
        .map(({ product_id, title }) => ({ product_id, title })),
      lowest_margin_pct: plan.lowest_margin_pct,
      not_checked: new Set(plan.lines.filter((l) => l.no_cost).map((l) => l.product_id)).size,
    }),
  };
}
