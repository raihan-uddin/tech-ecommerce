import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ChangeActionType,
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils";
import { placeLines, type Free } from "./place-lines";
import { TRY_AGAIN } from "./redis-outage";
import { StockBusyError, withStockLock } from "./stock-lock";

/**
 * Medusa checks stock one cart line at a time, in the cart and again when it reserves at
 * checkout. One product on two lines (in a builder package and on its own), or in a set and on
 * its own, passed with too few in stock and was oversold; and a line passed when only two
 * locations together had enough for it. Here all lines are judged together (issue 1775), per
 * inventory item: a set counts its parts, each with its required quantity, and each line has to
 * come from one location.
 */
export type StockLine = { id?: string; variant_id?: string | null; quantity: unknown };

type Level = { location_id: string; stocked_quantity: unknown; reserved_quantity: unknown };
type VariantRow = {
  id: string;
  manage_inventory?: boolean | null;
  allow_backorder?: boolean | null;
  inventory_items?:
    | {
        inventory_item_id: string;
        required_quantity?: number | null;
        inventory?: { location_levels?: Level[] | null } | null;
      }[]
    | null;
};

/** A line there is too little stock for: the units it asks for, and how many it can have. */
export type Shortage<L extends StockLine = StockLine> = {
  line: L;
  wanted: number;
  available: number;
};

type Options<L> = { changed?: StockLine[]; reserved?: boolean; first?: (line: L) => boolean };

/** What the lines' variants need, and what is free at each location the channel sells from. */
async function readStock(container: MedusaContainer, salesChannelId: string, variantIds: string[]) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const [{ data: variants }, { data: channels }] = await Promise.all([
    query.graph({
      entity: "product_variant",
      fields: [
        "id",
        "manage_inventory",
        "allow_backorder",
        "inventory_items.inventory_item_id",
        "inventory_items.required_quantity",
        "inventory_items.inventory.location_levels.location_id",
        "inventory_items.inventory.location_levels.stocked_quantity",
        "inventory_items.inventory.location_levels.reserved_quantity",
      ],
      filters: { id: [...new Set(variantIds)] },
    }),
    query.graph({
      entity: "sales_channel",
      fields: ["id", "stock_locations.id"],
      filters: { id: salesChannelId },
    }),
  ]);
  const free = new Map(
    (
      (channels[0] as { stock_locations?: ({ id: string } | null)[] | null } | undefined)
        ?.stock_locations ?? []
    ).flatMap((l) => (l ? [[l.id, new Map<string, number>()] as const] : [])),
  );
  const byId = new Map((variants as VariantRow[]).map((v) => [v.id, v]));
  for (const v of byId.values()) {
    for (const part of v.inventory_items ?? []) {
      for (const l of part.inventory?.location_levels ?? []) {
        free
          .get(l.location_id)
          ?.set(part.inventory_item_id, Number(l.stocked_quantity) - Number(l.reserved_quantity));
      }
    }
  }
  /** The parts of one unit; none when its stock is not tracked or may be sold on backorder. */
  const unitOf = (l: StockLine) => {
    const v = byId.get(l.variant_id ?? "");
    return new Map(
      v?.manage_inventory && !v.allow_backorder
        ? (v.inventory_items ?? []).map((p) => [p.inventory_item_id, p.required_quantity ?? 1])
        : [],
    );
  };
  return { free, unitOf };
}

type Reserved = {
  id: string;
  line_item_id?: string | null;
  inventory_item_id: string;
  location_id: string;
  quantity: unknown;
};

const reservationsOf = async (container: MedusaContainer, lines: StockLine[]) =>
  (await container
    .resolve(Modules.INVENTORY)
    .listReservationItems(
      { line_item_id: lines.flatMap((l) => l.id ?? []) },
      { take: null },
    )) as unknown as Reserved[];

/** Puts the lines at their locations; the ones that fit nowhere come back as shortages. */
function place<L extends StockLine>(
  lines: L[],
  units: Map<string, number>[],
  free: Free,
  options: Parameters<typeof placeLines>[2],
) {
  const needs = lines.map(
    (l, i) => new Map([...units[i]!].map(([part, n]) => [part, n * Number(l.quantity)])),
  );
  const { placed, left } = placeLines(needs, free, options);
  const shortages = lines.flatMap((line, i): Shortage<L>[] => {
    if (placed[i]) return [];
    const wanted = Number(line.quantity);
    let best: { parts?: Map<string, number>; fits: number } = { fits: 0 };
    for (const parts of left.values()) {
      const fits = Math.min(
        wanted,
        ...[...units[i]!].map(([part, n]) => Math.floor((parts.get(part) ?? 0) / n)),
      );
      if (fits > best.fits) best = { parts, fits };
    }
    // So the next short line of the same product is not promised the same units.
    for (const [part, n] of units[i]!) {
      best.parts?.set(part, best.parts.get(part)! - n * best.fits);
    }
    return [{ line, wanted, available: best.fits }];
  });
  return { placed, shortages };
}

/**
 * The lines of a cart or order (`lines`: all of them) that its sales channel has too little stock
 * for beside the other lines. Empty when everything fits. Reads only. A line comes from one
 * location, a set from a location with all its parts; two lines may come from two locations
 * (lib/place-lines.ts). Only the parts of `changed` are judged: a line that no longer fits must
 * not stop the customer from adding something else. Stock that is not tracked, or that may be
 * sold on backorder, is never limited.
 *
 * `reserved`: the lines' own reservations (by line id) already exist, and do not count against
 * them. `first`: lines that get theirs before the others when not everything fits.
 */
export async function stockShortages<L extends StockLine>(
  container: MedusaContainer,
  salesChannelId: string | null | undefined,
  lines: L[],
  { changed = lines, reserved = false, first = () => false }: Options<L> = {},
): Promise<Shortage<L>[]> {
  // Without a channel Medusa counts no location either.
  if (!salesChannelId || !changed.some((l) => l.variant_id)) return [];
  const ids = [...lines, ...changed].flatMap((l) => l.variant_id ?? []);
  const [{ free, unitOf }, own] = await Promise.all([
    readStock(container, salesChannelId, ids),
    reserved ? reservationsOf(container, lines) : [],
  ]);
  giveBack(free, own);
  const judged = new Set(changed.flatMap((l) => [...unitOf(l).keys()]));
  const units = lines.map((l) => new Map([...unitOf(l)].filter(([part]) => judged.has(part))));
  const rows = lines.map((line, i) => ({ line, unit: units[i]! })).filter((r) => r.unit.size);
  return place(
    rows.map((r) => r.line),
    rows.map((r) => r.unit),
    free,
    { first: rows.map((r) => first(r.line)) },
  ).shortages;
}

function giveBack(free: Map<string, Map<string, number>>, own: Reserved[]) {
  for (const r of own) {
    const parts = free.get(r.location_id);
    if (parts) {
      parts.set(r.inventory_item_id, (parts.get(r.inventory_item_id) ?? 0) + Number(r.quantity));
    }
  }
}

/**
 * Nothing to arrange: each line is at one location, and no location holds more reservations of
 * these products than it has pieces, so nothing was taken twice.
 */
async function isSettled(container: MedusaContainer, own: Reserved[]) {
  const at = new Map<string | null | undefined, string>();
  for (const r of own) {
    if ((at.get(r.line_item_id) ?? r.location_id) !== r.location_id) return false;
    at.set(r.line_item_id, r.location_id);
  }
  const levels = await container
    .resolve(Modules.INVENTORY)
    .listInventoryLevels(
      { inventory_item_id: [...new Set(own.map((r) => r.inventory_item_id))] },
      { take: null },
    );
  return own.every((r) =>
    levels.some(
      (l) =>
        l.inventory_item_id === r.inventory_item_id &&
        l.location_id === r.location_id &&
        Number(l.reserved_quantity) <= Number(l.stocked_quantity),
    ),
  );
}

/**
 * Medusa reserves every part of every line on its own, from the first location that has enough
 * for that part alone: two lines can take the same units, and a set's parts can end up at two
 * locations. This moves the reservations of an order's lines so that each line comes from one
 * location and nothing is taken twice; run it right after Medusa's reservation. Returns the
 * lines there is no place for: those stay where Medusa put them.
 *
 * Most orders need nothing: they are only read, without the stock lock, so a busy product does not
 * stop them. Else it throws StockBusyError when the lock is not free in time.
 */
export async function settleReservations<L extends StockLine>(
  container: MedusaContainer,
  salesChannelId: string | null | undefined,
  lines: L[],
): Promise<Shortage<L>[]> {
  if (!salesChannelId) return [];
  const reserved = await reservationsOf(container, lines);
  if (!reserved.length || (await isSettled(container, reserved))) return [];
  const items = reserved.map((r) => r.inventory_item_id);
  // Alone on these products, so of two orders that together took too much the later one sees it.
  return withStockLock(container, items, async () => {
    const [{ free, unitOf }, own] = await Promise.all([
      readStock(
        container,
        salesChannelId,
        lines.flatMap((l) => l.variant_id ?? []),
      ),
      reservationsOf(container, lines),
    ]);
    giveBack(free, own);
    const rows = lines
      .map((line) => ({
        line,
        unit: unitOf(line),
        at: own.filter((r) => r.line_item_id === line.id),
      }))
      .filter((r) => r.unit.size);
    const { placed, shortages } = place(
      rows.map((r) => r.line),
      rows.map((r) => r.unit),
      free,
      { prefer: rows.map((r) => r.at[0]?.location_id) },
    );
    const moves = rows.flatMap((r, i) =>
      r.at
        .filter((x) => placed[i] && x.location_id !== placed[i])
        .map((x) => ({ id: x.id, location_id: placed[i]! })),
    );
    if (moves.length) {
      await container.resolve(Modules.INVENTORY).updateReservationItems(moves);
    }
    return shortages;
  });
}

/** Medusa's own error for this, which the storefront knows. */
export const notEnoughStock = () =>
  new MedusaError(
    MedusaError.Types.NOT_ALLOWED,
    "Some variant does not have the required inventory",
    MedusaError.Codes.INSUFFICIENT_INVENTORY,
  );

/**
 * What a checkout throws when the stock stays busy: a workflow keeps a MedusaError's code, but not
 * the status of a StockBusyError. `stockBusyStatus` makes it a 503.
 */
export const busyAsRefusal = (err: unknown) =>
  err instanceof StockBusyError
    ? new MedusaError(MedusaError.Types.NOT_ALLOWED, TRY_AGAIN.message, TRY_AGAIN.code)
    : err;

/** On the route that places an order: no order was made, the shopper is asked to try again. */
export function stockBusyStatus(
  _req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    if ((body as { code?: unknown } | null)?.code !== TRY_AGAIN.code) return json(body);
    res.status(503);
    return json(TRY_AGAIN);
  };
  next();
}

/** Refuses (400, Medusa's own message and code) a cart with a shortage. */
export async function assertCartStock(...args: Parameters<typeof stockShortages>) {
  if ((await stockShortages(...args)).length) throw notEnoughStock();
}

/**
 * Before the shopper is sent to an online gateway (issue 1795): the whole cart, also a single
 * line. Medusa looks at the stock only when the order is made, and then the money is taken.
 */
export async function assertStockBeforePayment(container: MedusaContainer, collectionId: string) {
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment_collection",
    fields: ["cart.sales_channel_id", "cart.items.variant_id", "cart.items.quantity"],
    filters: { id: collectionId },
  });
  const cart = (
    data[0] as
      { cart?: { sales_channel_id?: string | null; items?: StockLine[] | null } | null } | undefined
  )?.cart;
  // Not a cart's collection (or none): core answers as it always does.
  await assertCartStock(container, cart?.sales_channel_id, cart?.items ?? []);
}

type OrderLine = {
  id: string;
  variant_id?: string | null;
  quantity: unknown;
  title?: string | null;
  variant_title?: string | null;
};
type OrderChange = {
  actions?:
    | ({
        action?: string;
        details?: { reference_id?: string; allow_backorder?: boolean } | null;
      } | null)[]
    | null;
};

/** Products named in the message, which closes by itself after a few seconds. */
const NAMED = 3;

/** What staff read: missing units by product name. */
export function shortStockText(short: Map<string, number>) {
  const list = (unit: string) =>
    [...short]
      .slice(0, NAMED)
      .map(([product, n]) => `${product}: ${n}${unit}`)
      .join("; ");
  const more = short.size - NAMED;
  const en = more > 0 ? ` and ${more} more product${more > 1 ? "s" : ""}` : "";
  const bn = more > 0 ? ` এবং আরও ${more}টি পণ্য` : "";
  return {
    en: `Not enough stock. ${list(" short")}${en}. Some may be reserved for other orders.`,
    bn: `যথেষ্ট স্টক নেই। ${list("টি কম")}${bn}। কিছু স্টক অন্য অর্ডারের জন্য সংরক্ষিত থাকতে পারে।`,
  };
}

/**
 * Before a staff draft order becomes an order (issue 1796), which is when its stock is reserved:
 * all its lines together, also a single one. Staff read which products are short and by how many,
 * in the language of their admin (`lang`); in both when it is not known.
 */
export async function assertDraftOrderStock(
  container: MedusaContainer,
  orderId: string,
  lang?: "en" | "bn",
) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const [{ data: orders }, { data: changes }] = await Promise.all([
    query.graph({
      entity: "order",
      fields: [
        "is_draft_order",
        "sales_channel_id",
        "items.id",
        "items.variant_id",
        "items.quantity",
        "items.title",
        "items.variant_title",
      ],
      filters: { id: orderId },
    }),
    query.graph({
      entity: "order_change",
      fields: ["actions.action", "actions.details"],
      filters: { order_id: orderId },
    }),
  ]);
  const order = orders[0] as unknown as
    | { is_draft_order?: boolean; sales_channel_id?: string | null; items?: (OrderLine | null)[] }
    | undefined;
  // Unknown, or an order already: core answers as it always does.
  if (!order?.is_draft_order) return;
  // Lines staff added with "allow backorder" are never limited, as in core's own check.
  const backorder = new Set(
    (changes as unknown as OrderChange[])
      .flatMap((c) => c.actions ?? [])
      .filter((a) => a?.action === ChangeActionType.ITEM_ADD && a.details?.allow_backorder)
      .map((a) => a!.details!.reference_id),
  );
  const lines = (order.items ?? []).filter((l): l is OrderLine => !!l && !backorder.has(l.id));
  const shortages = await stockShortages(container, order.sales_channel_id, lines);
  if (!shortages.length) return;
  const name = (l: OrderLine) =>
    l.variant_title && l.variant_title !== "Default"
      ? `${l.title} (${l.variant_title})`
      : `${l.title}`;
  const short = new Map<string, number>();
  for (const { line, wanted, available } of shortages) {
    short.set(name(line), (short.get(name(line)) ?? 0) + wanted - available);
  }
  const text = shortStockText(short);
  throw new MedusaError(
    MedusaError.Types.NOT_ALLOWED,
    lang ? text[lang] : `${text.en} / ${text.bn}`,
    MedusaError.Codes.INSUFFICIENT_INVENTORY,
  );
}
