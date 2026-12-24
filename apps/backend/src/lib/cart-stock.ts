import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ChangeActionType,
  ContainerRegistrationKeys,
  MedusaError,
} from "@medusajs/framework/utils";

/**
 * Medusa checks stock one cart line at a time, in the cart and again when it reserves at
 * checkout. One product on two lines (in a builder package and on its own), or in a set and on
 * its own, passed with too few in stock and was oversold. Here the lines are added up (issue
 * 1775), per inventory item: a set counts its parts, each with its required quantity.
 */
export type StockLine = { variant_id?: string | null; quantity: unknown };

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

type Options = { changed?: StockLine[]; reserved?: boolean };

/**
 * The lines of a cart or order (`lines`: all of them) that its sales channel has too little stock
 * for, once the lines before them have theirs. Empty when everything fits. Reads only. Only the
 * parts of `changed` are judged: a line that no longer fits must not stop the customer from adding
 * something else. Stock that is not tracked, or that may be sold on backorder, is never limited.
 *
 * `reserved`: the lines' own reservations already exist, and do not count against them.
 */
export async function stockShortages<L extends StockLine>(
  container: MedusaContainer,
  salesChannelId: string | null | undefined,
  lines: L[],
  { changed = lines, reserved = false }: Options = {},
): Promise<Shortage<L>[]> {
  const products = lines.filter((l) => l.variant_id);
  // Without a channel Medusa counts no location either.
  if (!salesChannelId || !products.length || !changed.some((l) => l.variant_id)) return [];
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
      filters: { id: [...new Set(products.map((l) => l.variant_id!))] },
    }),
    query.graph({
      entity: "sales_channel",
      fields: ["id", "stock_locations.id"],
      filters: { id: salesChannelId },
    }),
  ]);
  const locations = new Set(
    (
      (channels[0] as { stock_locations?: ({ id: string } | null)[] | null } | undefined)
        ?.stock_locations ?? []
    ).map((l) => l?.id),
  );
  const byId = new Map((variants as VariantRow[]).map((v) => [v.id, v]));
  const variantOf = (l: StockLine) => byId.get(l.variant_id ?? "");
  const limited = (v?: VariantRow) => !!v?.manage_inventory && !v.allow_backorder;
  const judged = new Set(
    changed
      .map(variantOf)
      .filter(limited)
      .flatMap((v) => (v!.inventory_items ?? []).map((p) => p.inventory_item_id)),
  );
  const left = new Map<string, number>();
  for (const variant of byId.values()) {
    for (const part of variant.inventory_items ?? []) {
      left.set(
        part.inventory_item_id,
        (part.inventory?.location_levels ?? [])
          .filter((l) => locations.has(l.location_id))
          .reduce((n, l) => n + Number(l.stocked_quantity) - Number(l.reserved_quantity), 0),
      );
    }
  }
  const take = (line: StockLine, units: number) => {
    for (const p of variantOf(line)?.inventory_items ?? []) {
      const n = units * (p.required_quantity ?? 1);
      left.set(p.inventory_item_id, left.get(p.inventory_item_id)! - n);
    }
  };
  // Given back first, those of backorder lines too: they take nothing from the others.
  if (reserved) {
    for (const l of products) if (variantOf(l)?.manage_inventory) take(l, -Number(l.quantity));
  }
  const shortages: Shortage<L>[] = [];
  for (const line of products) {
    if (!limited(variantOf(line))) continue;
    const parts = (variantOf(line)!.inventory_items ?? []).filter((p) =>
      judged.has(p.inventory_item_id),
    );
    if (!parts.length) continue;
    const wanted = Number(line.quantity);
    const fits = parts.map((p) =>
      Math.floor(left.get(p.inventory_item_id)! / (p.required_quantity ?? 1)),
    );
    const available = Math.max(0, Math.min(wanted, ...fits));
    if (available < wanted) shortages.push({ line, wanted, available });
    take(line, available);
  }
  return shortages;
}

/**
 * Refuses (400, Medusa's own message and code) a cart with a shortage. A cart with one line is
 * Medusa's own check, except where Medusa does not look: `single`.
 */
export async function assertCartStock(
  container: MedusaContainer,
  salesChannelId: string | null | undefined,
  lines: StockLine[],
  { single = false, ...options }: Options & { single?: boolean } = {},
) {
  if (!single && lines.filter((l) => l.variant_id).length < 2) return;
  if ((await stockShortages(container, salesChannelId, lines, options)).length) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Some variant does not have the required inventory",
      MedusaError.Codes.INSUFFICIENT_INVENTORY,
    );
  }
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
  await assertCartStock(container, cart?.sales_channel_id, cart?.items ?? [], { single: true });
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

/**
 * Before a staff draft order becomes an order (issue 1796), which is when its stock is reserved:
 * all its lines together, also a single one. Staff read which products are short and by how many,
 * in both languages (the admin does not translate server errors).
 */
export async function assertDraftOrderStock(container: MedusaContainer, orderId: string) {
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
  const list = (unit: string) => [...short].map(([product, n]) => `${product}: ${n} ${unit}`);
  throw new MedusaError(
    MedusaError.Types.NOT_ALLOWED,
    `Not enough stock. ${list("short").join("; ")}. ` +
      `Lower the quantity or add stock first. / ` +
      `যথেষ্ট স্টক নেই। ${list("কম").join("; ")}। ` +
      `পরিমাণ কমান অথবা আগে স্টক যোগ করুন।`,
    MedusaError.Codes.INSUFFICIENT_INVENTORY,
  );
}
