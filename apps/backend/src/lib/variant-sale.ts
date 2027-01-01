import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import {
  dealQuantities,
  hasRules,
  isFlash,
  LIST_FIELDS,
  keptForSome,
  soldOutPrices,
  type FlashList,
} from "./flash-deal";
import { CAMPAIGN_KEY } from "./price-campaign";
import { belowMinMargin, lowestAllowedPrice } from "./pricing-guard";
import { BULK_KEY } from "./quantity-prices";
import { CURRENCY } from "./seed-store";
import { readShopPrice, VARIANT_PRICE_FIELDS, type VariantPrice } from "./shop-price";

/**
 * "Put on sale" on the product screen (issue 2390). A sale of one variant is a Medusa **sale price
 * list** with that variant's price only, marked `metadata.single_sale = {variant_id, product_id}`;
 * no table of its own. The cart charges the lowest of the normal price, this list, campaigns and
 * bulk prices, so sales never stack. A flash deal is the same list with the flash-deal keys
 * (lib/flash-deal.ts), so the claimed bar, the cap and /deals work unchanged.
 *
 * A variant has at most one open own sale (current or upcoming): a save changes it, or makes a
 * new list once the last one has ended or was cancelled. Ended and cancelled lists stay as the
 * variant's sale history. Bulk-price lists and lists for customer groups are never written.
 */
export const SINGLE_SALE_KEY = "single_sale";
export const MAX_SALE_PERCENT = 90;

export type SaleState = "current" | "upcoming" | "ended" | "cancelled";
export type SaleList = FlashList & { title?: string | null };

const time = (v: Date | string | null | undefined) => (v ? new Date(v).getTime() : NaN);
const iso = (v: Date | string | null | undefined) => (v ? new Date(v).toISOString() : null);

/** Where a list stands at `now`. Not active (draft) = cancelled; no dates = always on. */
export function saleState(list: SaleList, now: Date): SaleState {
  if (list.status !== "active") return "cancelled";
  if (time(list.ends_at) <= now.getTime()) return "ended";
  if (time(list.starts_at) > now.getTime()) return "upcoming";
  return "current";
}

/**
 * A date-time staff typed: an ISO time with `Z` or an offset, or a Dhaka wall-clock time without
 * one (`2027-01-12T18:00`; Bangladesh has one offset all year, +06:00). Null when not a time.
 */
export function dhakaInstant(value: string): Date | null {
  const s = value.trim();
  const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(s);
  const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(s);
  if (!local && !zoned) return null;
  // A day or an hour that does not exist (30 February, 24:00) is refused, not rolled over.
  const [, y, mo, da, h, mi] = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s)!.map(Number);
  const days = new Date(Date.UTC(y!, mo!, 0)).getUTCDate();
  if (mo! < 1 || mo! > 12 || da! < 1 || da! > days || h! > 23 || mi! > 59) return null;
  const d = new Date(local ? `${s}+06:00` : s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** The sale price in whole taka: the amount sent, or `percent` off what customers pay now. */
export function saleAmount(
  paid: number,
  by: { sale_amount?: number | undefined; percent?: number | undefined },
): number {
  return by.sale_amount ?? Math.round((paid * (100 - by.percent!)) / 100);
}

export const percentOff = (paid: number | null, amount: number | null) =>
  paid && amount !== null ? Math.round(((paid - amount) / paid) * 1000) / 10 : null;

/** Whether a list is the variant's own one-variant sale. */
export const singleSaleOf = (list: SaleList): { variant_id?: string } | null => {
  const v = list.metadata?.[SINGLE_SALE_KEY];
  return v && typeof v === "object" && !Array.isArray(v) ? (v as { variant_id?: string }) : null;
};

export type VariantBase = {
  id: string;
  product_id: string;
  product_title: string;
  variant_title: string | null;
  sku: string | null;
  price_set_id: string | null;
  /** What customers pay without a sale (lib/shop-price.ts), or null (no price). */
  paid: number | null;
  call_for_price: boolean;
};

export async function loadVariantBase(
  container: MedusaContainer,
  variantId: string,
): Promise<VariantBase> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "product_variant",
    fields: ["id", "title", "sku", "product_id", "product.title", ...VARIANT_PRICE_FIELDS],
    filters: { id: variantId },
  });
  const v = data[0] as
    | {
        id: string;
        title?: string | null;
        sku?: string | null;
        product_id: string;
        product?: { title?: string | null } | null;
        prices?: VariantPrice[];
      }
    | undefined;
  if (!v) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Variant not found");
  const [{ data: links }, [info]] = await Promise.all([
    query.graph({
      entity: "product_variant_price_set",
      fields: ["price_set_id"],
      filters: { variant_id: variantId },
    }),
    container
      .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
      .listVariantPriceInfos({ variant_id: variantId }),
  ]);
  return {
    id: v.id,
    product_id: v.product_id,
    product_title: v.product?.title ?? "",
    variant_title: v.title ?? null,
    sku: v.sku ?? null,
    price_set_id: (links[0] as { price_set_id?: string } | undefined)?.price_set_id ?? null,
    paid: readShopPrice(v.prices).paid,
    call_for_price: info?.call_for_price ?? false,
  };
}

type ListPrice = {
  id: string;
  amount: number | string;
  currency_code: string;
  price_list_id?: string | null;
  min_quantity?: number | string | null;
  max_quantity?: number | string | null;
};

/** The variant's price-list prices for one unit in the shop's currency. */
async function listPricesOf(container: MedusaContainer, priceSetId: string | null) {
  if (!priceSetId) return [];
  const prices = (await container.resolve(Modules.PRICING).listPrices(
    { price_set_id: [priceSetId] },
    {
      select: ["id", "amount", "currency_code", "price_list_id", "min_quantity", "max_quantity"],
      take: null,
    },
  )) as ListPrice[];
  return prices.filter(
    (p) =>
      p.price_list_id &&
      p.currency_code === CURRENCY &&
      (p.min_quantity == null || Number(p.min_quantity) <= 1),
  );
}

/** The variant's own sale lists, any state, oldest first. */
export async function ownSaleLists(container: MedusaContainer, variantId: string) {
  const { rows } = (await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
    `select id from price_list
      where deleted_at is null and metadata -> '${SINGLE_SALE_KEY}' ->> 'variant_id' = ?`,
    [variantId],
  )) as { rows: { id: string }[] };
  if (!rows.length) return [];
  const lists = (await container
    .resolve(Modules.PRICING)
    .listPriceLists(
      { id: rows.map((r) => r.id) },
      { select: [...LIST_FIELDS, "title", "created_at", "updated_at"], take: null },
    )) as (SaleList & { created_at?: Date | string; updated_at?: Date | string })[];
  return lists.sort((a, b) => time(a.created_at) - time(b.created_at) || a.id.localeCompare(b.id));
}

/**
 * Why the variant's open sale list may not be written any more, or null: someone gave it a
 * customer group or rules, made it another type, or added other variants in Medusa's own price
 * list pages. A save or an end would then change more than this variant's public sale.
 * With `ending`, a price for one group or region is no reason: an end leaves the prices as they are.
 */
export async function listProblem(
  container: MedusaContainer,
  list: SaleList,
  priceSetId: string | null,
  ending = false,
): Promise<string | null> {
  if (list.metadata?.[CAMPAIGN_KEY]) {
    return "This price list belongs to a campaign. Change it in Promotions.";
  }
  if (list.type !== "sale" || hasRules(list)) {
    return "This sale's price list was changed in the old admin (customer groups or type). Change it there.";
  }
  const prices = (await container
    .resolve(Modules.PRICING)
    .listPrices(
      { price_list_id: [list.id] },
      { select: ["price_set_id", "rules_count"], take: null },
    )) as { price_set_id?: string | null; rules_count?: number | null }[];
  // A save would write over such a price. Ending the sale writes only the list's end or status.
  if (!ending && (prices.some((p) => p.rules_count) || keptForSome(list))) {
    return "A price of this sale is for one customer group or one region only (changed in the old admin). End the sale, then start a new one.";
  }
  if (prices.some((p) => p.price_set_id !== priceSetId)) {
    return "This sale's price list also holds other products now (changed in the old admin). Change it there.";
  }
  return null;
}

/** The open own sale (current or upcoming) that a save changes, or undefined. */
export const openSale = <T extends SaleList>(lists: readonly T[], now: Date) =>
  lists.find((l) => ["current", "upcoming"].includes(saleState(l, now)));

export type MarginInfo = {
  cost_amount: number | null;
  min_margin_pct: number;
  /** The lowest price at the minimum margin, or null without a cost price. */
  lowest_allowed_amount: number | null;
};

export async function marginInfo(
  container: MedusaContainer,
  variantId: string,
): Promise<MarginInfo> {
  const [[cost], settings] = await Promise.all([
    container
      .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
      .listVariantCosts({ variant_id: variantId }),
    container
      .resolve<{ getSetting(key: string): Promise<unknown> }>("shop_settings")
      .getSetting("pricing") as Promise<{ min_margin_pct?: number } | null>,
  ]);
  const costAmount = cost ? Number(cost.cost_amount) : null;
  const min = settings?.min_margin_pct ?? 0;
  return {
    cost_amount: costAmount,
    min_margin_pct: min,
    lowest_allowed_amount: costAmount === null ? null : lowestAllowedPrice(costAmount, min),
  };
}

/** The sale price is below cost plus the shop's minimum margin (no cost price: never). */
export const isBelowMargin = (amount: number, m: MarginInfo) =>
  belowMinMargin(amount, m.cost_amount, m.min_margin_pct);

/** The amount of the variant's price in an own list, or in its sold-out copy. */
function ownAmount(list: SaleList, prices: ListPrice[], base: VariantBase): number | null {
  const inList = prices.find((p) => p.price_list_id === list.id);
  if (inList) return Number(inList.amount);
  const kept = (soldOutPrices(list.metadata)[base.product_id] ?? []).find(
    (p) => p.variant_id === base.id && p.currency_code === CURRENCY,
  );
  return kept ? Number(kept.amount) : null;
}

export function flashOf(list: SaleList, productId: string) {
  if (!isFlash(list)) return null;
  return {
    quantity: dealQuantities(list.metadata)[productId] ?? null,
    sold_out: productId in soldOutPrices(list.metadata),
  };
}

/**
 * GET /admin/variants/:id/sale's answer: the price customers pay without a sale, the variant's own
 * sales (newest first) and the other public sale lists with a price for it (campaigns, lists made
 * in the old admin), read only. Margin facts only when `withCost`.
 */
export async function readVariantSale(
  container: MedusaContainer,
  variantId: string,
  withCost: boolean,
  now = new Date(),
) {
  const base = await loadVariantBase(container, variantId);
  const [own, prices] = await Promise.all([
    ownSaleLists(container, variantId),
    listPricesOf(container, base.price_set_id),
  ]);
  const ownIds = new Set(own.map((l) => l.id));
  const otherIds = [
    ...new Set(prices.map((p) => p.price_list_id!).filter((id) => !ownIds.has(id))),
  ];
  const others = otherIds.length
    ? ((await container
        .resolve(Modules.PRICING)
        .listPriceLists(
          { id: otherIds },
          { select: [...LIST_FIELDS, "title"], take: null },
        )) as SaleList[])
    : [];
  const sales = own
    .map((l) => {
      const amount = ownAmount(l, prices, base);
      return {
        price_list_id: l.id,
        /** For `expected` on a save or an end (a "changed meanwhile" check). */
        updated_at: iso(l.updated_at),
        state: saleState(l, now),
        starts_at: iso(l.starts_at),
        ends_at: iso(l.ends_at),
        amount,
        percent: percentOff(base.paid, amount),
        flash: flashOf(l, base.product_id),
      };
    })
    .reverse();
  const other_sales = others
    .filter((l) => l.type === "sale" && !hasRules(l) && l.metadata?.[BULK_KEY] !== true)
    .map((l) => {
      const amount = Math.min(
        ...prices.filter((p) => p.price_list_id === l.id).map((p) => Number(p.amount)),
      );
      return {
        price_list_id: l.id,
        title: l.title ?? "",
        state: saleState(l, now),
        starts_at: iso(l.starts_at),
        ends_at: iso(l.ends_at),
        amount,
        percent: percentOff(base.paid, amount),
      };
    });
  return {
    variant_id: base.id,
    paid_amount: base.paid,
    call_for_price: base.call_for_price,
    sales,
    other_sales,
    ...(withCost ? { margin: await marginInfo(container, variantId) } : {}),
  };
}
