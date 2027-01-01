import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { type AuditActor, actorEmail, recordAuditInTransaction } from "./audit/record";
import { loadClient } from "./client";
import { pricingContext } from "./search/documents";
import { CURRENCY } from "./seed-store";
import { readShopPrice, type VariantPrice } from "./shop-price";
import { withVariantPriceLock } from "./variant-price-lock";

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
  rules_count?: number | null;
  /** Only when asked for (`variantPrices`). */
  price_rules?: VariantPrice["price_rules"];
};
type VariantRow = { id: string; price_set_id: string; prices: PriceRow[] };

/**
 * The variants' price sets with every price in them, price-list prices included (a variant's
 * `prices` in a graph query leaves those out). `withRules`: each with its rules.
 */
async function variantPrices(container: MedusaContainer, variantIds: string[], withRules = false) {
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
        "rules_count",
      ],
      ...(withRules ? { relations: ["price_rules"] } : {}),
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

type BulkList = {
  id: string;
  title?: string | null;
  type?: string;
  status?: string;
  starts_at?: Date | string | null;
  ends_at?: Date | string | null;
  rules_count?: number | null;
  metadata?: Record<string, unknown> | null;
};

/**
 * What decides when a list sells from now on, and to whom. Two lists without rules and equal here
 * sell the same. `starts_at` is null once the start has passed (`bulkLists`).
 */
const sellsAs = (l: BulkList) =>
  JSON.stringify([
    l.type,
    l.status,
    ...[l.starts_at, l.ends_at].map((d) => d && new Date(d).getTime()),
  ]);

/**
 * The price list with staff's bulk prices, and the extra ones that sell exactly the same (issue
 * 2440: two first saves at once could each make one). Of several lists, one for every customer
 * comes before one for some, also when it is switched off or ended: the card then says so, and a
 * save does not go into a customer group's list when there is one for everyone. Then one that is
 * on, without dates first, then the oldest. A list that sells differently (switched off, an end or
 * a later start, for a customer group) is left alone.
 */
async function bulkLists(
  container: MedusaContainer,
): Promise<{ list: BulkList | undefined; extra: BulkList[]; others: BulkList[] }> {
  const now = Date.now();
  const all = (
    (await container.resolve(Modules.PRICING).listPriceLists(
      {},
      {
        select: [
          "id",
          "title",
          "type",
          "status",
          "starts_at",
          "ends_at",
          "rules_count",
          "metadata",
        ],
        take: null,
      },
    )) as unknown as BulkList[]
  )
    .filter((l) => l.metadata?.[BULK_KEY] === true)
    // A start that has passed changes nothing any more.
    .map((l) =>
      l.starts_at && new Date(l.starts_at).getTime() <= now ? { ...l, starts_at: null } : l,
    );
  const rank = (l: BulkList) =>
    (l.rules_count ? 3 : 0) + (l.status !== "active" ? 2 : l.starts_at || l.ends_at ? 1 : 0);
  const [list, ...others] = all.sort((a, b) => rank(a) - rank(b) || (a.id < b.id ? -1 : 1));
  const extra = list?.rules_count
    ? []
    : others.filter((l) => !l.rules_count && sellsAs(l) === sellsAs(list!));
  return { list, extra, others: others.filter((l) => !extra.includes(l)) };
}

/** A bulk price list as the card tells about it (issue 2442): whether, when and to whom it sells. */
export type BulkListInfo = {
  title: string;
  state: "on" | "off" | "ended" | "off_ended";
  /** Only a start that is still to come. */
  starts_at: string | null;
  ends_at: string | null;
  /** The customer groups it is for; empty: every customer, or see `limited`. */
  groups: string[];
  /** For some customers or a region only, and `groups` does not say which. */
  limited: boolean;
};

const GROUP_RULE = "customer.groups.id";

async function listInfo(
  container: MedusaContainer,
  list: BulkList,
  seesGroups: boolean,
  /** Every price it has for the variant is for one group or region. */
  ruled = false,
): Promise<BulkListInfo> {
  const { data } = list.rules_count
    ? await container.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "price_list",
        fields: ["price_list_rules.attribute", "price_list_rules.value"],
        filters: { id: list.id },
      })
    : { data: [] };
  const rules = ((data[0] as { price_list_rules?: unknown[] } | undefined)?.price_list_rules ??
    []) as { attribute: string; value: unknown }[];
  const ids = rules.filter((r) => r.attribute === GROUP_RULE).flatMap((r) => r.value as string[]);
  const groups =
    seesGroups && ids.length
      ? await container
          .resolve(Modules.CUSTOMER)
          .listCustomerGroups({ id: ids }, { select: ["name"], take: null })
      : [];
  const active = list.status === "active";
  const ended = !!list.ends_at && new Date(list.ends_at).getTime() <= Date.now();
  const iso = (d?: Date | string | null) => (d ? new Date(d).toISOString() : null);
  return {
    title: list.title ?? list.id,
    state: ended ? (active ? "ended" : "off_ended") : active ? "on" : "off",
    starts_at: iso(list.starts_at),
    ends_at: iso(list.ends_at),
    groups: groups.map((g) => g.name).sort(),
    limited: ruled || rules.some((r) => r.attribute !== GROUP_RULE) || groups.length < ids.length,
  };
}

/**
 * The card's own list (null before the first save), and the other bulk lists that sell this
 * variant, now or later. `seesGroups`: whether the reader may know the customer groups' names.
 */
export async function variantBulkLists(
  container: MedusaContainer,
  variantId: string,
  seesGroups: boolean,
) {
  const [[variant], { list, others }] = await Promise.all([
    variantPrices(container, [variantId]),
    bulkLists(container),
  ]);
  const other_lists: BulkListInfo[] = [];
  for (const l of others) {
    const rows = (variant?.prices ?? []).filter(
      (p) => p.price_list_id === l.id && p.currency_code === CURRENCY,
    );
    if (!rows.length) continue;
    const info = await listInfo(
      container,
      l,
      seesGroups,
      rows.every((p) => p.rules_count),
    );
    if (info.state === "on") other_lists.push(info);
  }
  return { list: list ? await listInfo(container, list, seesGroups) : null, other_lists };
}

/**
 * What staff see and edit on the variant page: the single-unit price customers pay (the region's
 * when set, else the shop price, as the Price box; issue 2415), null without one, and the saved
 * tiers.
 */
export async function readVariantTiers(container: MedusaContainer, variantId: string) {
  const [exists] = await container
    .resolve(Modules.PRODUCT)
    .listProductVariants({ id: [variantId] }, { select: ["id"], take: 1 });
  if (!exists) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Variant not found");
  const [variant] = await variantPrices(container, [variantId], true);
  const all = variant?.prices ?? [];
  const { list, extra } = await bulkLists(container);
  const lists = [list, ...extra].map((l) => l?.id);
  const rows = all
    .filter(
      (p) => p.price_list_id && lists.includes(p.price_list_id) && p.currency_code === CURRENCY,
    )
    .sort(
      (a, b) =>
        Number(a.min_quantity) - Number(b.min_quantity) || Number(a.amount) - Number(b.amount),
    );
  return {
    amount: readShopPrice(all).paid,
    tiers: rows.map((p): Tier => ({
      min_quantity: Number(p.min_quantity),
      amount: Number(p.amount),
    })),
    price_ids: rows.map((p) => p.id),
    /** One of them is for a customer group or region only: the card must not save over it. */
    restricted: rows.some((p) => !!p.rules_count),
  };
}

/**
 * The bulk price list's id. Made on first use, and extra lists that sell the same are merged into
 * it, both under a lock: saves at the same time get the same list. Call it before taking the
 * list's own price lock.
 */
export async function ensureBulkList(
  container: MedusaContainer,
  actor: AuditActor,
): Promise<string> {
  const found = await bulkLists(container);
  if (found.list && !found.extra.length) return found.list.id;
  return withVariantPriceLock(container, BULK_KEY, async () => {
    const { list, extra } = await bulkLists(container);
    if (!list) return createBulkList(container);
    if (extra.length) {
      await withVariantPriceLock(
        container,
        [list, ...extra].map((l) => l.id),
        () => mergeBulkLists(container, actor),
      );
    }
    return list.id;
  });
}

/**
 * Moves every price of the extra lists into the bulk list, as it is, and deletes the empty lists.
 * The lists sell the same, so every customer pays what they paid. All or nothing, with its entry
 * in the activity log (`price_list.bulk.merged`).
 */
async function mergeBulkLists(container: MedusaContainer, actor: AuditActor) {
  const { list, extra } = await bulkLists(container);
  if (!list || !extra.length) return;
  const email = await actorEmail(container, actor.user_id);
  await container
    .resolve(ContainerRegistrationKeys.PG_CONNECTION)
    .transaction(async (trx: { raw(sql: string, bindings: unknown[]): Promise<unknown> }) => {
      const merged: { id: string; title: string | null; prices: number }[] = [];
      for (const { id, title } of extra) {
        const { rowCount } = (await trx.raw(
          `update price set price_list_id = ?, updated_at = now()
            where price_list_id = ? and deleted_at is null`,
          [list.id, id],
        )) as { rowCount: number };
        await trx.raw(`update price_list set deleted_at = now(), updated_at = now() where id = ?`, [
          id,
        ]);
        merged.push({ id, title: title ?? null, prices: rowCount });
      }
      await recordAuditInTransaction(
        trx,
        {
          actor,
          action: "price_list.bulk.merged",
          entity_type: "price_list",
          entity_id: list.id,
          before: { price_lists: merged },
          after: { price_list_id: list.id },
        },
        email,
      );
    });
}

async function createBulkList(container: MedusaContainer): Promise<string> {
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
