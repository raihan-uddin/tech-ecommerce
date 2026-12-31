import { expect, request, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { staffEmail, staffState } from "./staff.ts";

/** The admin URL, as in playwright.config.ts. */
export const ADMIN_URL = process.env.E2E_ADMIN_URL ?? "http://localhost:9000";

/** API calls as a signed-in staff role (its saved session). */
export function staffApi(role: string): Promise<APIRequestContext> {
  return request.newContext({
    baseURL: ADMIN_URL,
    storageState: staffState(role),
    extraHTTPHeaders: { "x-forwarded-proto": "https" },
  });
}

/**
 * A sign-in secret for an account a test makes and throws away: random, made when the test runs.
 * Use this, never text written in a test file (the secret scanner reads every commit). It ends in
 * a digit, which the shop asks for: 1 in 15 random ones has none.
 */
export const throwawaySecret = (): string => `${randomBytes(12).toString("base64url")}7`;

/** The body of a 2xx response; anything else fails with the server's answer. */
export async function ok<T = Record<string, unknown>>(res: APIResponse): Promise<T> {
  expect(res.ok(), `${res.url()} → ${res.status()} ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

/** The seeded Developer, and the support access it has now (null: none, so it cannot sign in). */
export async function supportAccount(owner: APIRequestContext) {
  const { staff } = await ok<{ staff: { id: string; email: string; support: object | null }[] }>(
    await owner.get("/admin/staff"),
  );
  const developer = staff.find((s) => s.email === staffEmail("developer"));
  expect(developer, "the seeded Developer").toBeTruthy();
  return developer!;
}

/** Switches the Developer account on, for longer than any run of this suite takes. */
export const giveSupportAccess = async (owner: APIRequestContext, id: string) =>
  ok(
    await owner.post(`/admin/users/${id}/support-access`, {
      data: { duration: "24h", reason: "Automated admin tests" },
    }),
  );

/** The sales channel the shop sells on: the one its (first) stock location serves. */
export async function shopChannel(owner: APIRequestContext): Promise<string> {
  const location = await firstLocation(owner);
  const { stock_location } = await ok<{ stock_location: { sales_channels: { id: string }[] } }>(
    await owner.get(`/admin/stock-locations/${location.id}?fields=sales_channels.id`),
  );
  return stock_location.sales_channels[0]!.id;
}

/** Store API as a shopper, with the publishable key of the shop's sales channel. */
export async function storeApi(owner: APIRequestContext): Promise<APIRequestContext> {
  const channel = await shopChannel(owner);
  const { api_keys } = await ok<{
    api_keys: { token: string; sales_channels: { id: string }[] }[];
  }>(await owner.get("/admin/api-keys?type=publishable&fields=token,sales_channels.id"));
  const key = api_keys.find((k) => k.sales_channels.some((c) => c.id === channel));
  expect(key, "a publishable key for the shop's sales channel").toBeTruthy();
  return request.newContext({
    baseURL: ADMIN_URL,
    extraHTTPHeaders: { "x-publishable-api-key": key!.token },
  });
}

/** A published product with one variant, sold on the web channel. */
export async function createProduct(
  owner: APIRequestContext,
  { sku, manageInventory }: { sku: string; manageInventory: boolean },
) {
  // Shipping options are offered only for products with a shipping profile.
  const { shipping_profiles } = await ok<{ shipping_profiles: { id: string }[] }>(
    await owner.get("/admin/shipping-profiles?limit=1"),
  );
  const { product } = await ok<{
    product: { id: string; title: string; variants: { id: string }[] };
  }>(
    await owner.post("/admin/products", {
      data: {
        title: `E2E ${sku}`,
        status: "published",
        options: [{ title: "Default", values: ["Default"] }],
        sales_channels: [{ id: await shopChannel(owner) }],
        shipping_profile_id: shipping_profiles[0]!.id,
        variants: [
          {
            title: "Default",
            sku,
            options: { Default: "Default" },
            manage_inventory: manageInventory,
            prices: [{ currency_code: "bdt", amount: 5000 }],
          },
        ],
      },
    }),
  );
  return product;
}

/** The first (seeded) stock location. */
export async function firstLocation(owner: APIRequestContext) {
  const { stock_locations } = await ok<{ stock_locations: { id: string; name: string }[] }>(
    await owner.get("/admin/stock-locations?limit=1&order=created_at"),
  );
  return stock_locations[0]!;
}

const madeLocations: string[] = [];

/** A new stock location, not linked to the shop. Use with `test.afterEach(deleteLocations)`. */
export async function createLocation(owner: APIRequestContext, name: string) {
  const { stock_location } = await ok<{ stock_location: { id: string; name: string } }>(
    await owner.post("/admin/stock-locations", { data: { name } }),
  );
  madeLocations.push(stock_location.id);
  return stock_location;
}

/** Deletes the locations the test made, also when it failed: each is a column on staff screens. */
export async function deleteLocations() {
  if (!madeLocations.length) return;
  const owner = await staffApi("owner");
  for (const id of madeLocations.splice(0)) await deleteLocation(owner, id);
}

/**
 * Empties a location and deletes it: the admin refuses while something still needs it (issue
 * 2027). It stops selling first. `orders`: those with a parcel packed there that is not shipped.
 */
export async function deleteLocation(
  owner: APIRequestContext,
  id: string,
  orders: string[] = [],
): Promise<void> {
  await ok(
    await owner.post(`/admin/stock-locations/${id}/sales-channels`, {
      data: { remove: [await shopChannel(owner)] },
    }),
  );
  for (const order of orders) {
    const { order: found } = await ok<{
      order: { fulfillments: { id: string; location_id: string; canceled_at: string | null }[] };
    }>(await owner.get(`/admin/orders/${order}?fields=*fulfillments`));
    for (const f of found.fulfillments) {
      if (f.location_id !== id || f.canceled_at) continue;
      await ok(await owner.post(`/admin/orders/${order}/fulfillments/${f.id}/cancel`));
    }
  }
  const { reservations } = await ok<{ reservations: { id: string }[] }>(
    await owner.get(`/admin/reservations?limit=100&location_id[]=${id}`),
  );
  for (const r of reservations) await ok(await owner.delete(`/admin/reservations/${r.id}`));
  const { inventory_items } = await ok<{ inventory_items: { id: string }[] }>(
    await owner.get(`/admin/inventory-items?limit=100&location_levels[location_id]=${id}`),
  );
  for (const item of inventory_items) {
    await ok(
      await owner.post(`/admin/inventory-items/${item.id}/location-levels/${id}`, {
        data: { stocked_quantity: 0 },
      }),
    );
  }
  await ok(await owner.delete(`/admin/stock-locations/${id}`));
}

/** Sets a product's stock at a location (creates the level). Returns the inventory item id. */
export async function setStock(
  owner: APIRequestContext,
  sku: string,
  locationId: string,
  quantity: number,
): Promise<string> {
  const { inventory_items } = await ok<{ inventory_items: { id: string }[] }>(
    await owner.get(`/admin/inventory-items?sku=${encodeURIComponent(sku)}`),
  );
  const id = inventory_items[0]!.id;
  await ok(
    await owner.post(`/admin/inventory-items/${id}/location-levels`, {
      data: { location_id: locationId, stocked_quantity: quantity },
    }),
  );
  return id;
}

/** Stock of an inventory item at a location. */
export async function stockAt(owner: APIRequestContext, itemId: string, locationId: string) {
  const { inventory_levels } = await ok<{
    inventory_levels: { location_id: string; stocked_quantity: number }[];
  }>(await owner.get(`/admin/inventory-items/${itemId}/location-levels`));
  return inventory_levels.find((l) => l.location_id === locationId)?.stocked_quantity;
}

/**
 * An order for one unit of `variantId`, placed through the Store API: cash on delivery, or with
 * `pickup` collected and paid at the showroom.
 */
export async function placeOrder(
  owner: APIRequestContext,
  store: APIRequestContext,
  variantId: string,
  email = "shopper@e2e.invalid",
  pickup = false,
) {
  const { regions } = await ok<{ regions: { id: string }[] }>(
    await owner.get("/admin/regions?limit=1"),
  );
  const { cart } = await ok<{ cart: { id: string } }>(
    await store.post("/store/carts", {
      data: {
        region_id: regions[0]!.id,
        email,
        shipping_address: {
          first_name: "Test",
          last_name: "Shopper",
          address_1: "Road 1",
          city: "Dhaka",
          country_code: "bd",
          phone: "01700000000",
        },
        items: [{ variant_id: variantId, quantity: 1 }],
      },
    }),
  );
  const { shipping_options } = await ok<{
    shipping_options: { id: string; type: { code: string } }[];
  }>(await store.get(`/store/shipping-options?cart_id=${cart.id}`));
  const option = pickup
    ? shipping_options.find((o) => o.type.code === "store-pickup")
    : shipping_options[0];
  await ok(
    await store.post(`/store/carts/${cart.id}/shipping-methods`, {
      data: { option_id: option!.id },
    }),
  );
  const { payment_collection } = await ok<{ payment_collection: { id: string } }>(
    await store.post("/store/payment-collections", { data: { cart_id: cart.id } }),
  );
  await ok(
    await store.post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
      data: { provider_id: pickup ? "pp_showroom_default" : "pp_system_default" },
    }),
  );
  const done = await ok<{ type: string; order: { id: string; display_id: number } }>(
    await store.post(`/store/carts/${cart.id}/complete`),
  );
  expect(done.type, JSON.stringify(done)).toBe("order");
  return done.order;
}

/**
 * A sign-in request; over the per-minute limit (a retried or repeated run) it waits as long as
 * the server's Retry-After says, then tries once more. The hourly limit is not worth waiting for:
 * it fails and says so. Both sign-in routes have their own limit.
 */
export async function signInPost(
  request: APIRequestContext,
  path: string,
  options: Parameters<APIRequestContext["post"]>[1],
) {
  const res = await request.post(path, options);
  if (res.status() !== 429) return res;
  const wait = Number(res.headers()["retry-after"] ?? 60);
  expect(wait, "staff sign-in hourly limit reached: restart the backend").toBeLessThanOrEqual(90);
  test.setTimeout(test.info().timeout + (wait + 1) * 1000);
  await new Promise((r) => setTimeout(r, (wait + 1) * 1000));
  return request.post(path, options);
}
