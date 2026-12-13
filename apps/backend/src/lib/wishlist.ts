import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils";
import { DEMAND_MODULE } from "../modules/demand";
import type DemandModuleService from "../modules/demand/service";
import { WISHLIST_MODULE } from "../modules/wishlist";
import type WishlistModuleService from "../modules/wishlist/service";
import { createPriceAlertWorkflow } from "../workflows/demand/price-alerts";
import { demandProducts } from "./customer-demand";
import { assertDemandOn } from "./demand-settings";
import { currentPrices } from "./price-history";

// The signed-in customer's wishlist (issue 196). Every read and write is filtered on the session's
// customer id, so one customer can never see or change another's list.

/** Most items one wishlist holds. */
export const WISHLIST_MAX = 100;

/** 400 `wishlist_full`: the list already holds `WISHLIST_MAX` items, so nothing new was saved. */
export class WishlistFullError extends MedusaError {
  constructor() {
    super(MedusaError.Types.NOT_ALLOWED, `A wishlist holds up to ${WISHLIST_MAX} products`);
  }
}

/**
 * Postgres unique violation (23505). Medusa's repository maps it to an INVALID_DATA error whose
 * message ends in "already exists." (db-error-mapper) and drops the code, so both are checked.
 */
function isUniqueViolation(e: unknown): boolean {
  if ((e as { code?: unknown })?.code === "23505") return true;
  return (
    e instanceof MedusaError &&
    e.type === MedusaError.Types.INVALID_DATA &&
    /already exists\.?$/.test(e.message)
  );
}

const service = (c: MedusaContainer) => c.resolve<WishlistModuleService>(WISHLIST_MODULE);

/**
 * The customer's saved items, newest first, with each product's name, handle and photo. Items
 * whose product is no longer published are left out (they come back if it is published again).
 */
export async function listWishlist(container: MedusaContainer, customerId: string) {
  const rows = await service(container).listWishlistItems(
    { customer_id: customerId },
    { take: WISHLIST_MAX, order: { created_at: "DESC" } },
  );
  const [products, alerts] = await Promise.all([
    demandProducts(
      container,
      rows.map((r) => r.product_id),
    ),
    rows.length
      ? container
          .resolve<DemandModuleService>(DEMAND_MODULE)
          .listPriceAlerts(
            {
              customer_id: customerId,
              status: "active",
              variant_id: rows.map((r) => r.variant_id),
            },
            { select: ["variant_id", "target_amount"], take: null },
          )
      : [],
  ]);
  const watched = new Map(alerts.map((a) => [a.variant_id, a.target_amount]));
  return rows.flatMap(({ id, variant_id, product_id, added_amount, created_at }) => {
    const product = products.get(product_id);
    if (!product) return [];
    // The item's price-drop switch: the customer's waiting price alert for it, if any.
    const target = watched.get(variant_id);
    const price_alert = target === undefined ? null : { target_amount: target };
    return [{ id, variant_id, product_id, added_amount, created_at, product, price_alert }];
  });
}

/**
 * The wishlist's per-item price-drop switch (issue 196, owner 13 Dec): on = "email me when the
 * price goes below what it is now". It is the price alert of issue 905 (same table, trigger and
 * email), made for the signed-in customer: the target is today's shown price minus ৳1, the email
 * is the account's own (never one sent by the browser). Asking again moves the target to the
 * price now. 404 when the item is not on the customer's wishlist; 400 when the account has no
 * email, the product has no price to watch, or the shop turned alerts off.
 */
export async function watchWishlistPrice(
  container: MedusaContainer,
  customerId: string,
  variantId: string,
  locale: "en" | "bn",
) {
  await assertDemandOn(container, "notify_me");
  const [item] = await service(container).listWishlistItems(
    { customer_id: customerId, variant_id: variantId },
    { take: 1 },
  );
  if (!item) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Not on your wishlist");
  const [customer] = await container
    .resolve(Modules.CUSTOMER)
    .listCustomers({ id: customerId }, { select: ["email"] });
  const email = customer?.email?.trim().toLowerCase();
  if (!email) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "Add an email address to your account to get price alerts",
    );
  }
  const price = (await currentPrices(container, [item.product_id])).get(variantId);
  if (price === undefined || price < 2) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "This product has no price to watch");
  }
  await createPriceAlertWorkflow(container).run({
    input: {
      variant_id: variantId,
      email,
      target_amount: price - 1,
      locale,
      customer_id: customerId,
    },
  });
}

/** Turns the switch off: cancels the customer's waiting price alert for the variant, if any. */
export async function unwatchWishlistPrice(
  container: MedusaContainer,
  customerId: string,
  variantId: string,
) {
  await container.resolve<DemandModuleService>(DEMAND_MODULE).updatePriceAlerts({
    selector: { variant_id: variantId, customer_id: customerId, status: "active" },
    data: { status: "cancelled" },
  });
}

/**
 * Saves `variantIds` (a product page heart, or a guest's list merged at sign-in). Already saved,
 * unknown and unpublished variants are skipped; 404 when none of them is a published product.
 * `WISHLIST_MAX` is a limit, not an error: a merged guest list fills the room left, in the order
 * given (newest first); `WishlistFullError` only when not one new item fits (a heart on a full
 * list). The shown price now is kept with each new item.
 */
export async function addToWishlist(
  container: MedusaContainer,
  customerId: string,
  variantIds: string[],
) {
  const wishlist = service(container);
  const ids = [...new Set(variantIds)];
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["id", "product_id", "product.status"],
    filters: { id: ids },
  });
  const variants = (data as { id: string; product_id: string; product?: { status: string } }[])
    .filter((v) => v.product?.status === ProductStatus.PUBLISHED)
    .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  if (!variants.length) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Product not found");

  const saved = await wishlist.listWishlistItems(
    { customer_id: customerId },
    { select: ["variant_id"], take: null },
  );
  const have = new Set(saved.map((r) => r.variant_id));
  // Count, then insert: not atomic, so two requests at the same moment could each fill the last
  // places and go a few over. Bounded by the per-customer rate limit (middlewares.ts), and an
  // extra item or two harms nothing; a lock is not worth it here.
  const room = Math.max(0, WISHLIST_MAX - saved.length);
  const unsaved = variants.filter((v) => !have.has(v.id));
  if (unsaved.length && !room) throw new WishlistFullError();
  const fresh = unsaved.slice(0, room);
  const prices = await currentPrices(
    container,
    fresh.map((v) => v.product_id),
  );
  for (const v of fresh) {
    try {
      await wishlist.createWishlistItems({
        customer_id: customerId,
        variant_id: v.id,
        product_id: v.product_id,
        added_amount: prices.get(v.id) ?? null,
      });
    } catch (e) {
      // Saved by a second request at the same moment (another tab): already there.
      if (!isUniqueViolation(e)) throw e;
    }
  }
}

/** Removes one saved variant from the customer's own list; not there is not an error. */
export async function removeFromWishlist(
  container: MedusaContainer,
  customerId: string,
  variantId: string,
) {
  const wishlist = service(container);
  const rows = await wishlist.listWishlistItems(
    { customer_id: customerId, variant_id: variantId },
    { select: ["id"] },
  );
  if (rows.length) await wishlist.deleteWishlistItems(rows.map((r) => r.id));
}
