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

/** A part (inventory item) there is too little of, the variants that use it, and how many short. */
export type Shortage = { inventory_item_id: string; variant_ids: string[]; short: number };

type Options = { changed?: StockLine[]; reserved?: boolean };

/**
 * The parts `lines`, all the lines the cart will have, need more of than its sales channel has. Only the parts of `changed` are judged:
 * a line that no longer fits must not stop the customer from adding something else. Stock that
 * is not tracked, or that may be sold on backorder, is never limited.
 *
 * `reserved`: the lines' own reservations already exist, so nothing may be below zero.
 */
export async function stockShortages(
  container: MedusaContainer,
  salesChannelId: string | null | undefined,
  lines: StockLine[],
  { changed = lines, reserved = false }: Options = {},
): Promise<Shortage[]> {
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
  const usedBy = new Map<string, Set<string>>();
  for (const line of products) {
    const variant = variantOf(line);
    for (const part of variant?.inventory_items ?? []) {
      const id = part.inventory_item_id;
      if (!judged.has(id)) continue;
      let available =
        left.get(id) ??
        (part.inventory?.location_levels ?? [])
          .filter((l) => locations.has(l.location_id))
          .reduce((n, l) => n + Number(l.stocked_quantity) - Number(l.reserved_quantity), 0);
      const need = Number(line.quantity) * (part.required_quantity ?? 1);
      if (!reserved && limited(variant)) available -= need;
      // A backorder line takes nothing from the others: what it reserved does not count.
      if (reserved && variant?.manage_inventory && variant.allow_backorder) available += need;
      left.set(id, available);
      if (limited(variant)) usedBy.set(id, (usedBy.get(id) ?? new Set()).add(variant!.id));
    }
  }
  return [...left]
    .filter(([, n]) => n < 0)
    .map(([id, n]) => ({
      inventory_item_id: id,
      variant_ids: [...(usedBy.get(id) ?? [])],
      short: -n,
    }));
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
    l.variant_title && l.variant_title !== "Default" ? `${l.title} (${l.variant_title})` : l.title;
  const short = shortages.map((s) => ({
    products: [
      ...new Set(lines.filter((l) => s.variant_ids.includes(l.variant_id ?? "")).map(name)),
    ].join(", "),
    by: s.short,
  }));
  throw new MedusaError(
    MedusaError.Types.NOT_ALLOWED,
    `Not enough stock. ${short.map((s) => `${s.products}: ${s.by} short`).join("; ")}. ` +
      `Lower the quantity or add stock first. / ` +
      `যথেষ্ট স্টক নেই। ${short.map((s) => `${s.products}: ${s.by} কম`).join("; ")}। ` +
      `পরিমাণ কমান অথবা আগে স্টক যোগ করুন।`,
    MedusaError.Codes.INSUFFICIENT_INVENTORY,
  );
}
