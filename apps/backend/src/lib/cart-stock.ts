import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";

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

/**
 * Refuses (400, Medusa's own message and code) when `lines`, all the lines the cart will have,
 * need more of a part than the cart's sales channel has. Only the parts of `changed` are judged:
 * a line that no longer fits must not stop the customer from adding something else. Stock that
 * is not tracked, or that may be sold on backorder, is never limited.
 *
 * `reserved`: the lines' own reservations already exist, so nothing may be below zero.
 */
export async function assertCartStock(
  container: MedusaContainer,
  salesChannelId: string | null | undefined,
  lines: StockLine[],
  { changed = lines, reserved = false }: { changed?: StockLine[]; reserved?: boolean } = {},
) {
  const products = lines.filter((l) => l.variant_id);
  // One line is Medusa's own check. Without a channel Medusa counts no location either.
  if (products.length < 2 || !salesChannelId || !changed.some((l) => l.variant_id)) return;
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
    }
  }
  if ([...left.values()].some((n) => n < 0)) {
    throw new MedusaError(
      MedusaError.Types.NOT_ALLOWED,
      "Some variant does not have the required inventory",
      MedusaError.Codes.INSUFFICIENT_INVENTORY,
    );
  }
}
