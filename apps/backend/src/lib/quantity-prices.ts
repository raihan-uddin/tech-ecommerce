import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { loadClient } from "./client";
import { pricingContext } from "./search/documents";
import { CURRENCY } from "./seed-store";

/**
 * Bulk (quantity) prices, issue 905. They are Medusa's own tiered prices: prices with
 * `min_quantity` / `max_quantity`, which the cart applies by the line's quantity. Nothing here
 * calculates a price.
 *
 * Staff tiers from the variant page live in one **sale price list** marked
 * `metadata.bulk_pricing = true`, not on the variant: Medusa replaces all of a variant's own
 * prices whenever one is edited (the admin price editor, the catalogue import, call for price),
 * which would silently drop tiers kept there. A sale list charges the lower of its price and the
 * normal price, so a flash deal that is cheaper than a tier still wins.
 *
 * The storefront table is built from what the cart would charge at each quantity, so tiers
 * staff add with Medusa's own price-list quantity pricing show up too.
 */
export const BULK_KEY = "bulk_pricing";
export const MAX_TIERS = 4; // five columns with the single-unit price, as in Figma 198:3602
export const MAX_TIER_QUANTITY = 100_000;

export type Tier = { min_quantity: number; amount: number };
export type StoreTier = Tier & { max_quantity: number | null };

/** Whether this installation sells with bulk prices (`features.quantityPrices`). */
const enabledByClient = new Map<string, Promise<boolean>>();
export function quantityPricesEnabled(id = process.env.CLIENT ?? ""): Promise<boolean> {
  let pending = enabledByClient.get(id);
  if (!pending) {
    pending = loadClient(id).then(
      (c) =>
        (c as unknown as { features?: { quantityPrices?: boolean } }).features?.quantityPrices ===
        true,
      () => false,
    );
    enabledByClient.set(id, pending);
  }
  return pending;
}

/**
 * Tiers must start at 2 or more units, rise in quantity and fall in price, all below the
 * single-unit price: a tier that costs more would never be charged (Medusa takes the lowest).
 */
export function assertSaneTiers(tiers: readonly Tier[], base: number | null) {
  const fail = (message: string) => {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, message);
  };
  if (!tiers.length) return;
  if (base === null) fail("Bulk prices need a normal price. Set the price first.");
  let quantity = 1;
  let amount = base!;
  for (const t of tiers) {
    if (t.min_quantity <= quantity) fail("Each bulk price must start at a higher quantity.");
    if (t.amount >= amount) {
      fail(`Each bulk price must be lower than the one before it (${amount}); got ${t.amount}.`);
    }
    quantity = t.min_quantity;
    amount = t.amount;
  }
}

/**
 * The tiers, lowest quantity first, as prices. Each runs up to the unit before the next one; the
 * last has no upper limit.
 */
export const tierPrices = (tiers: readonly Tier[]) =>
  tiers.map((t, i) => ({
    currency_code: CURRENCY,
    amount: t.amount,
    min_quantity: t.min_quantity,
    max_quantity: tiers[i + 1] ? tiers[i + 1]!.min_quantity - 1 : null,
  }));

type PriceRow = {
  id: string;
  amount: number;
  currency_code: string;
  min_quantity?: number | string | null;
  max_quantity?: number | string | null;
  price_list_id?: string | null;
};
type VariantRow = { id: string; price_set_id: string; prices: PriceRow[] };

/**
 * The variants' price sets with every price in them, price-list prices included (a variant's
 * `prices` in a graph query leaves those out).
 */
async function variantPrices(container: MedusaContainer, variantIds: string[]) {
  if (!variantIds.length) return [];
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant_price_set",
    fields: ["variant_id", "price_set_id"],
    filters: { variant_id: variantIds },
  });
  const links = data as { variant_id: string; price_set_id: string }[];
  const prices = (await container.resolve(Modules.PRICING).listPrices(
    { price_set_id: links.map((l) => l.price_set_id) },
    {
      select: [
        "id",
        "amount",
        "currency_code",
        "min_quantity",
        "max_quantity",
        "price_list_id",
        "price_set_id",
      ],
      take: null,
    },
  )) as unknown as (PriceRow & { price_set_id: string })[];
  return links.map((l): VariantRow => ({
    id: l.variant_id,
    price_set_id: l.price_set_id,
    prices: prices.filter((p) => p.price_set_id === l.price_set_id),
  }));
}

const num = (v: number | string | null | undefined) => (v == null ? null : Number(v));

/** The variant's own single-unit price: no price list, no quantity. Null for call for price. */
function baseAmount(prices: readonly PriceRow[]): number | null {
  const row = prices.find(
    (p) => !p.price_list_id && p.currency_code === CURRENCY && (num(p.min_quantity) ?? 1) <= 1,
  );
  return row ? Number(row.amount) : null;
}

/** Ids of the price lists that hold staff's bulk prices (normally one). */
async function bulkListIds(container: MedusaContainer): Promise<string[]> {
  const lists = await container
    .resolve(Modules.PRICING)
    .listPriceLists({}, { select: ["id", "metadata"], take: null });
  return lists
    .filter((l) => (l.metadata as Record<string, unknown> | null)?.[BULK_KEY] === true)
    .map((l) => l.id)
    .sort();
}

/** What staff see and edit on the variant page: the single-unit price and the saved tiers. */
export async function readVariantTiers(container: MedusaContainer, variantId: string) {
  const [exists] = await container
    .resolve(Modules.PRODUCT)
    .listProductVariants({ id: [variantId] }, { select: ["id"], take: 1 });
  if (!exists) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Variant not found");
  const [variant] = await variantPrices(container, [variantId]);
  const all = variant?.prices ?? [];
  const lists = await bulkListIds(container);
  const rows = all
    .filter(
      (p) => p.price_list_id && lists.includes(p.price_list_id) && p.currency_code === CURRENCY,
    )
    .sort((a, b) => Number(a.min_quantity) - Number(b.min_quantity));
  return {
    amount: baseAmount(all),
    tiers: rows.map((p): Tier => ({
      min_quantity: Number(p.min_quantity),
      amount: Number(p.amount),
    })),
    price_ids: rows.map((p) => p.id),
    lists,
  };
}

/** The bulk price list, created on first use. */
export async function ensureBulkList(container: MedusaContainer, lists: string[]): Promise<string> {
  if (lists[0]) return lists[0];
  const [list] = await container.resolve(Modules.PRICING).createPriceLists([
    {
      title: "Bulk pricing",
      description:
        "Quantity prices set on variant pages (Bulk prices card). Keep this list active and without dates or customer groups.",
      type: "sale",
      status: "active",
      metadata: { [BULK_KEY]: true },
    } as never,
  ]);
  return list!.id;
}

/**
 * Per variant, the unit price the cart charges from each quantity up, in this pricing context
 * (Medusa's own calculation at every quantity where some price starts or stops). Only variants
 * with more than one price level are returned; neighbouring quantities at the same price are one
 * level. `maxLevels` caps the quantities looked at (the product page table).
 */
export const MAX_PRICE_LEVELS = 32;
let levelCapLogged = false;

export async function quantityLevels(
  container: MedusaContainer,
  variantIds: string[],
  context: Record<string, unknown> & { currency_code: string },
  maxLevels = MAX_PRICE_LEVELS,
): Promise<Map<string, StoreTier[]>> {
  const out = new Map<string, StoreTier[]>();
  const variants = await variantPrices(container, variantIds);
  // Every quantity at which some price in the shop's currency starts or stops applying.
  const points = new Set<number>([1]);
  for (const v of variants) {
    for (const p of v.prices) {
      if (p.currency_code !== context.currency_code) continue;
      const min = num(p.min_quantity);
      const max = num(p.max_quantity);
      if (min !== null && min > 1) points.add(min);
      if (max !== null && max >= 1) points.add(max + 1);
    }
  }
  if (points.size < 2) return out;
  // One price calculation per quantity: capped. Only the default cap is a surprise worth a log
  // (the product page asks for fewer on purpose), and only once per process.
  if (points.size > maxLevels && maxLevels === MAX_PRICE_LEVELS && !levelCapLogged) {
    levelCapLogged = true;
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(
        `quantity prices: ${points.size} price quantities in ${context.currency_code}; only the first ${maxLevels} are used`,
      );
  }
  const quantities = [...points].sort((a, b) => a - b).slice(0, maxLevels);
  const pricing = container.resolve(Modules.PRICING);
  const sets = variants.map((v) => v.price_set_id);
  const levels = await Promise.all(
    quantities.map(async (quantity) => {
      const prices = await pricing.calculatePrices(
        { id: sets },
        { context: { ...context, quantity } as never },
      );
      return new Map(prices.map((p) => [p.id, p.calculated_amount]));
    }),
  );
  for (const v of variants) {
    const tiers: StoreTier[] = [];
    let honest = true;
    for (const [i, quantity] of quantities.entries()) {
      const amount = levels[i]!.get(v.price_set_id);
      if (amount == null) {
        honest = false; // no price at some quantity: nothing honest to show
        break;
      }
      const last = tiers.at(-1);
      if (last?.amount === Number(amount)) continue;
      if (last) last.max_quantity = quantity - 1;
      tiers.push({ min_quantity: quantity, max_quantity: null, amount: Number(amount) });
    }
    if (honest && tiers.length > 1) out.set(v.id, tiers);
  }
  return out;
}

/**
 * The unit price for `quantity` from a variant's levels (`quantityLevels`), whole taka, or null
 * when it has none (then its single-unit price applies).
 */
export function unitPriceAt(levels: readonly StoreTier[] | undefined, quantity: number) {
  const level = [...(levels ?? [])].reverse().find((l) => quantity >= l.min_quantity);
  return level ? Math.round(level.amount) : null;
}

/**
 * For the product page: per variant, the unit price the cart charges from each quantity up,
 * for a shopper who is not in a customer group. Only variants with more than one price level
 * are returned; neighbouring quantities at the same price are one level.
 */
export async function storeQuantityPrices(
  container: MedusaContainer,
  productId: string,
): Promise<{ variant_id: string; tiers: StoreTier[] }[]> {
  const context = await pricingContext(container);
  if (!context) return [];
  const ids = await container
    .resolve(Modules.PRODUCT)
    .listProductVariants({ product_id: [productId] }, { select: ["id"], take: null });
  const levels = await quantityLevels(
    container,
    ids.map((v) => v.id),
    context,
    12,
  );
  return [...levels].map(([variant_id, tiers]) => ({ variant_id, tiers }));
}
