import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { catalogueChanged } from "../lib/builder/catalogue-version";
import { syncSearchProducts } from "../lib/search/sync";
import { revalidateProducts } from "../lib/storefront-revalidate";

/**
 * Keeps the Meilisearch `products` index current (#161, ADR 0007): every catalogue, price or
 * stock event re-indexes the affected products. Rebuilding a document is idempotent, so repeated
 * or out-of-order events are harmless. Failures are logged, never thrown: a search outage must
 * not fail a staff edit or an order; `search:reindex` repairs any gap.
 *
 * The same events revalidate the storefront's product pages and listings (#737), so stock and
 * price changes show at once instead of after the storefront's safety cache lifetime.
 */

type Data = { id?: string | string[]; ids?: string[]; price_set_ids?: string[] };

const ids = (data: Data): string[] =>
  [data.id, data.ids].flat().filter((x): x is string => typeof x === "string");

const productIdsOf = (rows: unknown[], key = "product_id") =>
  rows.flatMap((r) => {
    const v = (r as Record<string, unknown>)[key];
    return typeof v === "string" ? [v] : [];
  });

/** Products whose variants use these price sets (variant ↔ price set link). */
async function productsForPriceSets(container: MedusaContainer, priceSetIds: string[]) {
  if (!priceSetIds.length) return [];
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant_price_set",
    fields: ["variant.product_id"],
    filters: { price_set_id: priceSetIds },
  });
  return (data as { variant?: { product_id?: string } }[]).flatMap((r) =>
    r.variant?.product_id ? [r.variant.product_id] : [],
  );
}

async function productsForInventoryItems(container: MedusaContainer, itemIds: string[]) {
  if (!itemIds.length) return [];
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "inventory_item",
    fields: ["id", "variants.product_id"],
    filters: { id: itemIds },
  });
  return (data as { variants?: { product_id?: string }[] }[]).flatMap((i) =>
    productIdsOf(i.variants ?? []),
  );
}

/** The products an event touches. */
export async function affectedProducts(
  container: MedusaContainer,
  name: string,
  data: Data,
): Promise<string[]> {
  // Price lists: the event names the price sets it touched; status or date changes do not, so
  // all price sets of the list are used.
  if (name.startsWith("price-list.")) {
    let sets = data.price_set_ids ?? [];
    if (!sets.length && ids(data).length) {
      const prices = await container
        .resolve(Modules.PRICING)
        .listPrices({ price_list_id: ids(data) }, { select: ["price_set_id"] });
      sets = prices.map((p) => p.price_set_id!).filter(Boolean);
    }
    return productsForPriceSets(container, [...new Set(sets)]);
  }
  const list = ids(data);
  if (!list.length) return [];
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  if (name.startsWith("product.")) return list;
  if (name.startsWith("product-variant.")) {
    const variants = await container
      .resolve(Modules.PRODUCT)
      .listProductVariants({ id: list }, { select: ["product_id"], withDeleted: true });
    return productIdsOf(variants);
  }
  if (name.startsWith("product-category.")) {
    const { data: cats } = await query.graph({
      entity: "product_category",
      fields: ["products.id"],
      filters: { id: list },
    });
    return (cats as { products?: { id: string }[] }[]).flatMap((c) =>
      (c.products ?? []).map((p) => p.id),
    );
  }
  if (name.startsWith("inventory-item.")) return productsForInventoryItems(container, list);
  // Inventory module events fire on every path (admin, checkout reservations, fulfilment).
  if (name.startsWith("inventory.")) {
    const inventory = container.resolve(Modules.INVENTORY);
    const opts = { select: ["inventory_item_id"], withDeleted: true };
    const rows = name.startsWith("inventory.inventory-level.")
      ? await inventory.listInventoryLevels({ id: list }, opts)
      : await inventory.listReservationItems({ id: list }, opts);
    return productsForInventoryItems(container, productIdsOf(rows, "inventory_item_id"));
  }
  return [];
}

export default async function searchSync({
  event: { name, data },
  container,
}: SubscriberArgs<Data>) {
  // The Package Builder's kept catalogue is made of the same data (issue 1582).
  catalogueChanged();
  let products: string[] = [];
  try {
    products = await affectedProducts(container, name, data);
    await syncSearchProducts(container, products);
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .warn(`[search] sync failed after ${name}: ${(err as Error).message}`);
  }
  await revalidateProducts(container, products);
}

export const config: SubscriberConfig = {
  event: [
    "product.created",
    "product.updated",
    "product.deleted",
    "product-variant.created",
    "product-variant.updated",
    "product-variant.deleted",
    "product-category.updated",
    "inventory-item.updated",
    "inventory.inventory-level.created",
    "inventory.inventory-level.updated",
    "inventory.inventory-level.deleted",
    "inventory.reservation-item.created",
    "inventory.reservation-item.updated",
    "inventory.reservation-item.deleted",
    "price-list.created",
    "price-list.updated",
    "price-list.prices_added",
    "price-list.prices_updated",
    "price-list.prices_removed",
  ],
};
