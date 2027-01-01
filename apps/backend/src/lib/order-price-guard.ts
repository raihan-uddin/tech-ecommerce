import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MathBN, MedusaError, Modules } from "@medusajs/framework/utils";
import { PRICING_EXTRAS_MODULE } from "../modules/pricing-extras";
import type PricingExtrasModuleService from "../modules/pricing-extras/service";
import { minMarginPct } from "./margin-check";
import { namesOf } from "./price-margin-guard";
import {
  BELOW_ZERO,
  FEWER_PIECES,
  MORE_PIECES,
  NOT_AN_AMOUNT,
  NOT_CONVERTED,
  ORDER_NEEDS_COST_VIEW,
  OTHER_CURRENCY,
  orderBelowMarginMessage,
} from "./price-margin-text";
import { belowMinMargin, lowestAllowedPrice } from "./pricing-guard";
import { can, deny, staffAccess } from "./rbac/guard";
import { OWNER_ROLE } from "./rbac/matrix";
import { CURRENCY } from "./seed-store";

/**
 * A price typed on a staff order or an order edit: below cost plus the shop's minimum margin only by
 * the Owner, with a reason, as every other price (lib/price-margin-guard.ts).
 *
 * - Looked at: what the customer pays per piece, after the discounts of the line.
 * - Only a line whose unit price is lower than the shop's own price for this customer and quantity:
 *   a promotion has its own check when it is switched on (lib/promotion-margin-guard.ts).
 * - Only a new line, one that costs less per piece than before, one with more pieces, or one that
 *   keeps a bulk price with too few pieces for it. A price agreed earlier never stops an edit that
 *   leaves it alone.
 * - No known cost, and an item staff typed in themselves: no check. The activity log has the latter.
 * - No item or delivery costs less than 0, for the Owner too (`belowZero`).
 * - Without `cost.view`: refused for every such line, whatever the amount, so the answer never tells
 *   how high the cost is.
 *
 * Confirm decides, on Medusa's own preview of the edit. While typing, all but the Owner hear it at
 * once. Returns, claims and exchanges have other routes, where an item for nothing is normal.
 */
export type OrderLine = {
  id: string;
  variant_id?: string | null;
  title?: string | null;
  sku?: string | null;
  quantity: number;
  unit_price: number;
  /** What is paid for the whole line, after its discounts. */
  paid: number;
  /** Pieces that are in a parcel. */
  packed?: number;
};
/** One line for the answer, with `cost.view` only. */
type LowLine = { name: string; quantity: number; price: number; lowest_price: number };
/** For the activity log: every price that was typed, low or not, and every item typed by hand. */
export type TypedPrice = {
  item_id?: string;
  variant_id?: string;
  /** Of an item typed by hand, and whether a product of the shop has this name or SKU. */
  title?: string;
  named_as_product?: boolean;
  quantity: number;
  was: number | null;
  now: number;
  paid_each: number;
};
/** As the activity log keeps them. */
export type TypedPrices = { typed_prices: TypedPrice[]; typed_items_left_out?: number };
export type OrderPriceRefusal = {
  type: "not_allowed";
  code: "below_margin" | "needs_cost_view";
  message: string;
  lines?: LowLine[];
};

/** A new line, more pieces, or a lower unit price. */
const sellsLower = (before: OrderLine | undefined, after: OrderLine) =>
  !before || after.quantity > before.quantity || after.unit_price < before.unit_price;

/** More pieces at the price of an earlier day. */
const morePieces = (before: OrderLine | undefined, after: OrderLine) =>
  !!before && after.quantity > before.quantity && after.unit_price === before.unit_price;

type Priced = { quantity: number; unit_price: number; paid: number };
/** How much less `after` is paid than at the price per piece of `before`, in paisa. */
const fall = (before: Priced, after: Priced) =>
  Math.round(((before.paid * after.quantity) / before.quantity - after.paid) * 100);

/** Medusa rounds a discount up to the next taka per line: that much is not a lower price. */
const ROUNDING = 100; // paisa

type PastLine = Priced & { item_id: string; discount: number; typed: boolean };

/**
 * Of lines that keep their quantity (or less) and unit price, but are paid less per piece: the ids
 * of those that count as sold lower. Not when nobody ever typed the price and the discount did not
 * grow: a fixed coupon weighs more on fewer pieces. Nor for the one taka of rounding, counted over
 * all edits since the last one that took off more, so that it never adds up.
 *
 * A price is typed when Medusa marks the line so, or when the order's own price of it is not the one
 * the line was made with. The same price sent along with a new quantity, as its pages do, is not.
 */
async function paidLess(
  container: MedusaContainer,
  orderId: string,
  pairs: { before: OrderLine; after: OrderLine }[],
): Promise<Set<string>> {
  if (!pairs.length) return new Set();
  const { rows } = (await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
    `select oi.item_id, oi.quantity::float8 as quantity,
        coalesce(oi.unit_price, li.unit_price)::float8 as unit_price,
        li.is_custom_price or coalesce(oi.unit_price, li.unit_price) <> li.unit_price as typed,
        coalesce((select sum(a.amount) from order_line_item_adjustment a
          where a.item_id = oi.item_id and a.version = oi.version and a.deleted_at is null), 0)::float8
          as discount
      from order_item oi join order_line_item li on li.id = oi.item_id
      where oi.order_id = ? and oi.deleted_at is null and oi.quantity > 0
      order by oi.version desc`,
    [orderId],
  )) as { rows: Omit<PastLine, "paid">[] };
  const less = new Set<string>();
  for (const { before, after } of pairs) {
    const past = rows
      .filter((r) => r.item_id === before.id)
      .map((r) => ({ ...r, paid: r.unit_price * r.quantity - r.discount }));
    const now = past[0];
    const discount = after.unit_price * after.quantity - after.paid;
    const same = after.unit_price === before.unit_price;
    if (now && !now.typed && same && discount <= now.discount) continue;
    let most = fall(before, after);
    for (let n = 1; n < past.length; n++) {
      const [older, newer] = [past[n]!, past[n - 1]!];
      if (older.unit_price !== newer.unit_price || fall(older, newer) > ROUNDING) break;
      most = Math.max(most, fall(older, after));
    }
    if (most > ROUNDING) less.add(after.id);
  }
  return less;
}

type Delivery = { id: string; amount: number };
type Lines = { items: OrderLine[]; delivery: Delivery[] };

/**
 * An item or a delivery for less than 0. A placed order keeps one that the edit leaves as it is; a
 * draft does not, so it is taken out first.
 */
export function belowZero(before: Lines & { draft: boolean }, after: Lines): boolean {
  const items = after.items.some((l) => {
    if (!l.quantity || (l.unit_price >= 0 && l.quantity > 0)) return false;
    const was = before.items.find((b) => b.id === l.id);
    return before.draft || was?.unit_price !== l.unit_price || was.quantity !== l.quantity;
  });
  const delivery = after.delivery.some((d) => {
    if (d.amount >= 0) return false;
    return before.draft || before.delivery.find((b) => b.id === d.id)?.amount !== d.amount;
  });
  return items || delivery;
}
const refuseBelowZero = () => new MedusaError(MedusaError.Types.INVALID_DATA, BELOW_ZERO);

type RawLine = {
  id: string;
  variant_id?: string | null;
  title?: string | null;
  variant_sku?: string | null;
  quantity: unknown;
  unit_price: unknown;
  adjustments?: { amount: unknown }[] | null;
  detail?: { fulfilled_quantity?: unknown } | null;
  actions?: { id: string }[];
};
const lineOf = (i: RawLine): OrderLine => {
  const off = MathBN.sum(0, ...(i.adjustments ?? []).map((a) => a.amount as number));
  return {
    id: i.id,
    variant_id: i.variant_id,
    title: i.title,
    sku: i.variant_sku,
    quantity: Number(i.quantity),
    unit_price: Number(i.unit_price),
    paid: MathBN.sub(MathBN.mult(i.unit_price as number, i.quantity as number), off).toNumber(),
    packed: Number(i.detail?.fulfilled_quantity ?? 0),
  };
};

type RawOrder = {
  is_draft_order?: boolean;
  items?: RawLine[];
  shipping_methods?: { id: string; amount: unknown }[];
};
const linesOf = (order: unknown): Lines => ({
  items: ((order as RawOrder).items ?? []).map(lineOf),
  delivery: ((order as RawOrder).shipping_methods ?? []).map((m) => ({
    id: m.id,
    amount: Number(m.amount),
  })),
});

async function savedOrder(container: MedusaContainer, orderId: string) {
  const order = await container.resolve(Modules.ORDER).retrieveOrder(orderId, {
    relations: ["items", "items.adjustments", "shipping_methods"],
  });
  return { ...linesOf(order), draft: !!(order as unknown as RawOrder).is_draft_order };
}

/** Which of these names are the title or the SKU of a product, whatever their case. */
async function productNames(container: MedusaContainer, names: string[]): Promise<Set<string>> {
  if (!names.length) return new Set();
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const same = names.map((n) => ({ $ilike: n.replace(/[\\%_]/g, "\\$&") }));
  const [{ data: products }, { data: variants }] = await Promise.all([
    query.graph({
      entity: "product",
      fields: ["title"],
      filters: { $or: same.map((title) => ({ title })) } as never,
    }),
    query.graph({
      entity: "variant",
      fields: ["sku"],
      filters: { $or: same.map((sku) => ({ sku })) } as never,
    }),
  ]);
  return new Set(
    [
      ...(products as unknown as { title: string }[]).map((p) => p.title),
      ...(variants as unknown as { sku: string }[]).map((v) => v.sku),
    ].map((n) => n.toLowerCase()),
  );
}

/** The items typed by hand, without a product, for the activity log. Never refused. */
async function typedByHand(
  container: MedusaContainer,
  lines: (Omit<OrderLine, "id" | "paid"> & { id?: string; was?: number; paid_each?: number })[],
): Promise<TypedPrice[]> {
  const nameOf = (n?: string | null) => (n ?? "").trim();
  const names = lines.flatMap((l) => [nameOf(l.title), nameOf(l.sku)]).filter(Boolean);
  const known = await productNames(container, [...new Set(names)]);
  return lines.map((l) => ({
    ...(l.id ? { item_id: l.id } : {}),
    title: nameOf(l.title),
    named_as_product: [l.title, l.sku].some((n) => known.has(nameOf(n).toLowerCase())),
    quantity: l.quantity,
    was: l.was ?? null,
    now: l.unit_price,
    paid_each: l.paid_each ?? l.unit_price,
  }));
}

/** What the cart takes the price from (Medusa's `fieldsForPricingContext`), groups included. */
const PRICING_FIELDS = [
  "id",
  "sales_channel_id",
  "currency_code",
  "region_id",
  "customer_id",
  "shipping_address.city",
  "shipping_address.country_code",
  "shipping_address.province",
  "shipping_address.postal_code",
  "email",
  "customer.id",
  "customer.groups.id",
];

const at = (l: { variant_id?: string | null; quantity: number }) => `${l.variant_id} ${l.quantity}`;

/**
 * The shop's own price now of each product at each quantity (`at`), for this order's customer:
 * group, bulk and deal prices.
 */
async function shopPrices(container: MedusaContainer, orderId: string, lines: OrderLine[]) {
  const prices = new Map<string, number | null>();
  if (!lines.length) return prices;
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const [{ data: orders }, { data: variants }] = await Promise.all([
    query.graph({ entity: "order", fields: PRICING_FIELDS, filters: { id: orderId } }),
    query.graph({
      entity: "variant",
      fields: ["id", "price_set.id"],
      filters: { id: lines.map((l) => l.variant_id!) },
    }),
  ]);
  const context = Object.fromEntries(
    Object.entries(orders[0] ?? {}).filter(([, v]) => v !== null && v !== undefined),
  );
  const setOf = new Map(
    (variants as unknown as { id: string; price_set?: { id: string } | null }[]).map((v) => [
      v.id,
      v.price_set?.id,
    ]),
  );
  const pricing = container.resolve(Modules.PRICING);
  for (const quantity of new Set(lines.map((l) => l.quantity))) {
    const here = lines.filter((l) => l.quantity === quantity && setOf.get(l.variant_id!));
    if (!here.length) continue;
    const found = await pricing.calculatePrices(
      { id: [...new Set(here.map((l) => setOf.get(l.variant_id!)!))] },
      { context: { ...context, quantity } as never },
    );
    const amountOf = new Map(found.map((p) => [p.id, p.calculated_amount]));
    for (const l of here) {
      const amount = amountOf.get(setOf.get(l.variant_id!)!);
      prices.set(at(l), amount == null ? null : Number(amount));
    }
  }
  return prices;
}

/**
 * `refusal`: null when every price may be saved. `typed`: what the activity log keeps. `now`: the
 * lines as the open edit has them before this change, for an item that was not saved yet.
 */
export async function checkOrderPrices(
  container: MedusaContainer,
  orderId: string,
  before: OrderLine[],
  after: OrderLine[],
  seesCost: boolean,
  now: OrderLine[] = [],
): Promise<{ refusal: OrderPriceRefusal | null; typed: TypedPrice[] }> {
  const was = new Map(before.map((l) => [l.id, l]));
  const earlier = new Map([...now, ...before].map((l) => [l.id, l]));
  const lines = after.filter((l) => l.variant_id && l.quantity > 0);
  const less = await paidLess(
    container,
    orderId,
    lines.flatMap((after) => {
      const before = was.get(after.id);
      if (!before || sellsLower(before, after) || fall(before, after) <= 0) return [];
      return [{ before, after }];
    }),
  );
  const lower = (l: OrderLine) => sellsLower(was.get(l.id), l) || less.has(l.id);
  // Fewer pieces: a bulk price of the shop may be for more of them, and then counts as typed.
  const fewer = lines.filter((l) => l.quantity < (earlier.get(l.id)?.quantity ?? 0));
  const shop = await shopPrices(container, orderId, [
    ...lines.filter(lower),
    ...fewer,
    ...fewer.map((l) => ({ ...earlier.get(l.id)!, variant_id: l.variant_id })),
  ]);
  const priceOf = (l: OrderLine) => shop.get(at(l)) ?? null;
  const losesBulk = (l: OrderLine) => {
    const own = fewer.includes(l) ? priceOf(l) : null;
    const then = own && priceOf({ ...earlier.get(l.id)!, variant_id: l.variant_id });
    return !!own && !!then && then < own && l.unit_price < own;
  };
  const changed = lines.filter((l) => lower(l) || losesBulk(l));
  const raised = lines.filter(
    (l) => !changed.includes(l) && l.unit_price > was.get(l.id)!.unit_price,
  );
  if (!changed.length && !raised.length) return { refusal: null, typed: [] };

  const typed: TypedPrice[] = [...changed, ...raised]
    .filter((l) =>
      was.has(l.id)
        ? was.get(l.id)!.unit_price !== l.unit_price || losesBulk(l)
        : priceOf(l) !== l.unit_price,
    )
    .map((l) => ({
      item_id: l.id,
      variant_id: l.variant_id!,
      quantity: l.quantity,
      was: was.get(l.id)?.unit_price ?? priceOf(l),
      now: l.unit_price,
      paid_each: Math.round((l.paid / l.quantity) * 100) / 100,
    }));

  const agreed = changed.filter((l) => l.unit_price < (priceOf(l) ?? Infinity));
  if (!agreed.length) return { refusal: null, typed };
  const [costs, minimum] = await Promise.all([
    container
      .resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE)
      .listVariantCosts(
        { variant_id: [...new Set(agreed.map((l) => l.variant_id!))] },
        { take: null },
      ),
    minMarginPct(container),
  ]);
  const costOf = new Map(costs.map((c) => [c.variant_id, Number(c.cost_amount)]));
  const known = agreed.filter((l) => (costOf.get(l.variant_id!) ?? 0) > 0);
  if (!known.length) return { refusal: null, typed };
  const help = (refused: OrderLine[]) => {
    const more = refused.some((l) => morePieces(was.get(l.id), l));
    // An item with packed pieces can only be lowered to their number, not taken out.
    const kept = (l: OrderLine) =>
      was.has(l.id) ? !lower(l) : l.unit_price === earlier.get(l.id)!.unit_price;
    const bulk = refused.filter((l) => losesBulk(l) && kept(l));
    const less = bulk.length > 0 && bulk.every((l) => !earlier.get(l.id)!.packed);
    return (more ? ` ${MORE_PIECES}` : "") + (less ? ` ${FEWER_PIECES}` : "");
  };
  if (!seesCost) {
    return {
      refusal: {
        type: "not_allowed",
        code: "needs_cost_view",
        message: ORDER_NEEDS_COST_VIEW + help(known),
      },
      typed,
    };
  }
  const low = known.filter((l) => {
    // The whole line, in paisa: a discount need not divide by the quantity.
    const paid = Math.round(l.paid * 100);
    const cost = Math.round(l.quantity * costOf.get(l.variant_id!)! * 100);
    return paid <= 0 || belowMinMargin(paid, cost, minimum);
  });
  if (!low.length) return { refusal: null, typed };
  const ids = [...new Set(low.map((l) => l.variant_id!))];
  const names = new Map(
    await Promise.all(ids.map(async (id) => [id, await namesOf(container, [id])] as const)),
  );
  return {
    refusal: {
      type: "not_allowed",
      code: "below_margin",
      message: orderBelowMarginMessage(await namesOf(container, ids)) + help(low),
      lines: low.map((l) => ({
        name: names.get(l.variant_id!)!,
        quantity: l.quantity,
        price: Math.floor((l.paid / l.quantity) * 100) / 100,
        lowest_price: lowestAllowedPrice(costOf.get(l.variant_id!)!, minimum),
      })),
    },
    typed,
  };
}

/** For the audit entry (lib/audit/core-writes.ts). */
type Locals = { belowMarginReason?: string; typedPrices?: TypedPrices };

const LOG_ITEMS = 50;
const LOG_PRODUCTS = 20; // places kept for products, whatever else was typed
const LOG_TITLE = 200;
/** Below what one log entry holds (`MAX_STORED_JSON`), with room for the rest of it. */
const LOG_SIZE = 12_000;

/**
 * What fits in the log: products, items named as one, the other products, the rest. Of each kind the
 * lowest price first.
 */
export function forLog(typed: TypedPrice[]): TypedPrices | undefined {
  if (!typed.length) return undefined;
  const sorted = [...typed].sort((a, b) => a.paid_each - b.paid_each);
  const products = sorted.filter((t) => t.variant_id);
  const byHand = sorted.filter((t) => !t.variant_id);
  const inOrder = [
    ...products.slice(0, LOG_PRODUCTS),
    ...byHand.filter((t) => t.named_as_product),
    ...products.slice(LOG_PRODUCTS),
    ...byHand.filter((t) => !t.named_as_product),
  ];
  const typed_prices: TypedPrice[] = [];
  let size = 0;
  for (const t of inOrder.slice(0, LOG_ITEMS)) {
    const title = t.title?.replace(/\p{Cc}/gu, " ").slice(0, LOG_TITLE);
    const kept = title === undefined ? t : { ...t, title };
    size += JSON.stringify(kept).length + 1;
    if (size > LOG_SIZE) break;
    typed_prices.push(kept);
  }
  const left = typed.length - typed_prices.length;
  return { typed_prices, ...(left ? { typed_items_left_out: left } : {}) };
}

const preview = (req: MedusaRequest) =>
  req.scope.resolve(Modules.ORDER).previewOrderChange(req.params.id!) as unknown as Promise<
    RawOrder & { items: RawLine[] }
  >;

/** Confirm of a staff order's edit and of an order edit. Runs under the order's lock. */
export async function orderPricesConfirm(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const locals = res.locals as Locals;
  const access = staffAccess(req);
  const before = await savedOrder(req.scope, req.params.id!);
  const after = linesOf(await preview(req));
  if (belowZero(before, after)) return next(refuseBelowZero());
  const { refusal, typed } = await checkOrderPrices(
    req.scope,
    req.params.id!,
    before.items,
    after.items,
    can(access, "cost.view"),
  );
  const byHand = after.items.flatMap((l) => {
    const was = before.items.find((b) => b.id === l.id);
    const same = was?.unit_price === l.unit_price && was.quantity === l.quantity;
    if (l.variant_id || !l.quantity || same) return [];
    const paid_each = Math.round((l.paid / l.quantity) * 100) / 100;
    return [{ ...l, was: was?.unit_price, paid_each }];
  });
  locals.typedPrices = forLog([...typed, ...(await typedByHand(req.scope, byHand))]);
  if (!refusal) {
    delete locals.belowMarginReason; // not needed, so not logged
    return next();
  }
  const mayGoOn = refusal.code === "below_margin" && access.role === OWNER_ROLE;
  if (mayGoOn && locals.belowMarginReason) return next();
  res.status(409).json(refusal);
}

/** "Convert to order": not with an item, a quantity or a delivery below 0. Under the order's lock. */
export async function draftAmountsGuard(
  req: MedusaRequest,
  _: MedusaResponse,
  next: MedusaNextFunction,
) {
  const saved = await savedOrder(req.scope, req.params.id!);
  const below = belowZero({ items: [], delivery: [], draft: true }, saved);
  next(below ? new MedusaError(MedusaError.Types.INVALID_DATA, NOT_CONVERTED) : undefined);
}

type TypedItem = {
  variant_id?: string | null;
  title?: string | null;
  variant_sku?: string | null;
  sku?: string | null;
  quantity?: number;
  unit_price?: number | null;
};

/**
 * While staff type: an item added or changed in an open edit. Below 0 is for nobody. With any other
 * price the Owner goes on, and gives the reason at Confirm, which looks again, whoever confirms.
 *
 * A price sent with a changed item that is the one it has in the edit now counts as not sent: to
 * change the number of pieces, staff need no right to change prices (issue 2511). Any other price
 * needs `prices.edit`, which the permission rule of these routes leaves to this check
 * (rbac/route-table.ts). Runs under the order's lock, so the price is the one of now.
 */
export async function orderPriceTyped(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const access = staffAccess(req);
  const body = (req.validatedBody ?? req.body ?? {}) as TypedItem & { items?: TypedItem[] };
  const line = (id: string, item: TypedItem, now?: OrderLine): OrderLine => {
    const quantity = item.quantity ?? now?.quantity ?? 0;
    const unit_price = item.unit_price ?? now!.unit_price;
    const variant_id = now?.variant_id ?? item.variant_id;
    return { id, variant_id, quantity, unit_price, paid: unit_price * quantity };
  };
  let after: OrderLine[];
  let now: OrderLine[] = [];
  const { item_id, action_id } = req.params;
  if (!item_id && !action_id) {
    after = (body.items ?? []).map((i, n) =>
      line(`new ${n}`, { ...i, unit_price: i.unit_price ?? 0 }),
    );
  } else {
    const found = (await preview(req)).items.find((i) =>
      item_id ? i.id === item_id : i.actions?.some((a) => a.id === action_id),
    );
    now = found ? [lineOf(found)] : [];
    if (body.unit_price !== undefined) {
      if (body.unit_price === now[0]?.unit_price) delete body.unit_price;
      else if (!can(access, "prices.edit")) {
        return deny(req, res, `Your role (${access.role}) does not allow this.`, ["prices.edit"]);
      }
    }
    after = now.map((l) => line(l.id, body, l)); // none: Medusa answers for it
  }
  const before = await savedOrder(req.scope, req.params.id!);
  if (belowZero(before, { items: after, delivery: [] })) return next(refuseBelowZero());
  if (access.role === OWNER_ROLE) return next();
  // Without a price the shop's own is taken.
  if (body.items) after = after.filter((_, n) => body.items![n]!.unit_price != null);
  const { refusal } = await checkOrderPrices(
    req.scope,
    req.params.id!,
    before.items,
    after,
    can(access, "cost.view"),
    now,
  );
  if (refusal) res.status(409).json(refusal);
  else next();
}

/** The price of a delivery typed on a draft's edit or an order edit: below 0 is for nobody. */
export function deliveryPriceTyped(
  req: MedusaRequest,
  _: MedusaResponse,
  next: MedusaNextFunction,
) {
  const { custom_amount } = (req.validatedBody ?? {}) as { custom_amount?: number | null };
  next((custom_amount ?? 0) < 0 ? refuseBelowZero() : undefined);
}

/** An amount as Medusa takes it here: a number, a text or `{value, precision}`. NaN: none of them. */
function amountOf(given: unknown): number {
  const value = given && typeof given === "object" ? (given as { value: unknown }).value : given;
  if (typeof value === "number") return value;
  return /^-?\d+(\.\d+)?$/.test(String(value)) ? Number(value) : NaN;
}

/** What `newOrderPrices` needs to know of the request. */
export type PriceCheck = { sees_cost: boolean; reason: boolean };

/**
 * POST /admin/draft-orders: only in the shop's currency, which costs are in. With items (no screen
 * does it) no Confirm follows, so the order is checked as it is made, its promotions included
 * (workflows/hooks/normal-email.ts).
 */
export async function newOrderPrices(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.validatedBody as {
    region_id: string;
    currency_code?: string | null;
    items?: TypedItem[];
    shipping_methods?: { amount: unknown }[];
    additional_data?: Record<string, unknown>;
  };
  const invalid = (message: string) =>
    next(new MedusaError(MedusaError.Types.INVALID_DATA, message));
  const [region] = body.currency_code
    ? [body]
    : await req.scope.resolve(Modules.REGION).listRegions({ id: body.region_id });
  // No such region: Medusa answers for it.
  if (region && region.currency_code!.toLowerCase() !== CURRENCY) return invalid(OTHER_CURRENCY);
  const items = body.items ?? [];
  const amounts = [
    ...items.flatMap((i) => (i.unit_price == null ? [] : [amountOf(i.unit_price)])),
    ...(body.shipping_methods ?? []).map((m) => amountOf(m.amount)),
  ];
  if (!amounts.every(Number.isFinite)) return invalid(NOT_AN_AMOUNT);
  if (amounts.some((n) => n < 0) || items.some((i) => i.quantity! < 0)) return invalid(BELOW_ZERO);

  const typed = items.filter((i) => i.variant_id && i.unit_price != null);
  const locals = res.locals as Locals;
  const byHand = await typedByHand(
    req.scope,
    items
      .filter((i) => !i.variant_id)
      .map((i) => ({
        title: i.title,
        sku: i.variant_sku ?? i.sku,
        quantity: i.quantity!,
        unit_price: amountOf(i.unit_price ?? 0),
      })),
  );
  locals.typedPrices = forLog([
    ...typed.map((i) => {
      const now = amountOf(i.unit_price);
      const { variant_id, quantity } = i as { variant_id: string; quantity: number };
      return { variant_id, quantity, was: null, now, paid_each: now };
    }),
    ...byHand,
  ]);
  if (!typed.length) {
    delete locals.belowMarginReason;
    return next();
  }
  const price_check: PriceCheck = {
    sees_cost: can(staffAccess(req), "cost.view"),
    reason: !!locals.belowMarginReason,
  };
  body.additional_data = { ...body.additional_data, price_check };
  next();
}

/** Throws when the new order may not be kept: the workflow then takes it back. */
export async function assertNewOrderPrices(
  container: MedusaContainer,
  orderId: string,
  check: PriceCheck,
) {
  const { items } = await savedOrder(container, orderId);
  const { refusal } = await checkOrderPrices(container, orderId, [], items, check.sees_cost);
  if (!refusal || (refusal.code === "below_margin" && check.reason)) return;
  throw new MedusaError(MedusaError.Types.NOT_ALLOWED, refusal.message, refusal.code);
}
