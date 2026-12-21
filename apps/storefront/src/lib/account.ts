import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import type { HttpTypes } from "@medusajs/types";
import type { Locale } from "next-intl";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { localePath } from "../i18n/alternates.ts";
import { toSavedAddress, type SavedAddress } from "./addresses.ts";
import { AUTH_COOKIE, backendClientHeaders } from "./backend-headers.ts";
import { medusa } from "./medusa.ts";
import { ORDER_FIELDS } from "./order.ts";
import { toOrderRow, type OrderRow, type Tracking } from "./orders.ts";
import { ownAlerts, type OwnAlert, type OwnRequest } from "./own-demand.ts";
import { routes } from "./routes.ts";
import { warrantyRows, type WarrantyOrder, type WarrantyRow } from "./warranty.ts";

const gone = (err: unknown) =>
  err instanceof FetchError && (err.status === 401 || err.status === 403);

/**
 * The signed-in customer (session cookie → GET /store/customers/me), or null when there is no
 * session or the backend no longer accepts it (expired, password changed). Other failures throw.
 * Read once per request.
 */
export const currentCustomer = cache(async (): Promise<HttpTypes.StoreCustomer | null> => {
  if (!(await cookies()).has(AUTH_COOKIE)) return null;
  try {
    const { customer } = await medusa().store.customer.retrieve(
      // metadata.signed_up_with: "google" for an account made with Google (#920): no password.
      { fields: "id,first_name,last_name,phone,email,metadata" },
      await backendClientHeaders(),
    );
    return customer;
  } catch (err) {
    if (gone(err)) return null;
    throw err;
  }
});

/**
 * How the signed-in customer can sign in (#920): password (mobile number) and Google. Null when
 * it cannot be read: Profile then leaves the Google row out instead of failing.
 */
export async function loginMethods(): Promise<{ password: boolean; google: boolean } | null> {
  try {
    const { logins } = await medusa().client.fetch<{
      logins: { password: boolean; google: boolean };
    }>("/store/customers/me/logins", { headers: await backendClientHeaders() });
    return logins;
  } catch (err) {
    // Profile still works without it: no Google row, and the password row from the account.
    if (!gone(err)) console.warn("login methods unavailable", err);
    return null;
  }
}

/** The login page, which sends the shopper back to `path` (locale-free) after signing in. */
function toLogin(locale: Locale, path: string): never {
  redirect(
    `${localePath(routes.login, locale)}?next=${encodeURIComponent(localePath(path, locale))}`,
  );
}

/** The signed-in customer; signed-out visitors go to login and come back to `path`. */
export async function requireCustomer(locale: Locale, path: string) {
  return (await currentCustomer()) ?? toLogin(locale, path);
}

/** A session that ended between two calls is a signed-out visit, not an error page. */
async function signedIn<T>(locale: Locale, path: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    if (gone(err)) toLogin(locale, path);
    throw err;
  }
}

/**
 * Tabs, counts and search work on the whole list in memory (lib/orders.ts): the Store API filters
 * by Medusa's order status, not by shipment state. A customer with more orders than this sees the
 * newest ones.
 */
export const MAX_ORDERS = 200;

/** The customer's own orders, newest first (GET /store/orders). */
export const listOrders = cache(async (locale: Locale, path: string): Promise<OrderRow[]> => {
  const { orders } = await signedIn(locale, path, async () =>
    medusa().store.order.list(
      {
        limit: MAX_ORDERS,
        order: "-created_at",
        // payment_collections.payments is on Medusa's allowed list for store orders
        // (allowedStoreOrderExtraFields); it is all the payment label needs (as paidOnline).
        fields: "+fulfillment_status,*items,*payment_collections.payments",
      },
      await backendClientHeaders(),
    ),
  );
  return orders.map(toOrderRow);
});

/** The customer's saved addresses, the default first (GET /store/customers/me/addresses). */
export const listAddresses = cache(
  async (locale: Locale, path: string): Promise<SavedAddress[]> => {
    const { addresses } = await signedIn(locale, path, async () =>
      medusa().store.customer.listAddress({ limit: 50 }, await backendClientHeaders()),
    );
    return addresses.map(toSavedAddress).sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  },
);

/**
 * The customer's own stock and price alerts, newest first (GET /store/demand/alerts; issues 925
 * and 905).
 */
export const listAlerts = cache(async (locale: Locale, path: string): Promise<OwnAlert[]> =>
  ownAlerts(
    await signedIn(locale, path, async () =>
      medusa().client.fetch<Parameters<typeof ownAlerts>[0]>("/store/demand/alerts", {
        method: "GET",
        headers: await backendClientHeaders(),
      }),
    ),
  ),
);

/** One saved product of the customer's wishlist (GET /store/customers/me/wishlist, issue 196). */
export interface WishlistItem {
  variant_id: string;
  product_id: string;
  /** The shown price when it was saved (whole taka), if it had one. */
  added_amount: number | null;
  /** The price-drop switch is on: the customer's waiting price alert for it. */
  price_alert: { target_amount: number } | null;
}

/** The customer's wishlist, newest first; published products only. */
export async function listWishlist(locale: Locale, path: string): Promise<WishlistItem[]> {
  const { items } = await signedIn(locale, path, async () =>
    medusa().client.fetch<{ items: WishlistItem[] }>("/store/customers/me/wishlist", {
      method: "GET",
      headers: await backendClientHeaders(),
    }),
  );
  return items;
}

/** The customer's own quote and product requests, newest first (GET /store/demand/requests). */
export async function listRequests(locale: Locale, path: string): Promise<OwnRequest[]> {
  const { requests } = await signedIn(locale, path, async () =>
    medusa().client.fetch<{ requests: OwnRequest[] }>("/store/demand/requests", {
      method: "GET",
      headers: await backendClientHeaders(),
    }),
  );
  return requests;
}

/** Delivered orders read at once for the warranty list. */
const WARRANTY_BATCH = 6;

/**
 * The customer's products under warranty (issue 925), from their delivered orders. The order list
 * has neither the product metadata (warranty months) nor the fulfilments, so each delivered order
 * of the customer's own list is read once more: its items carry `variant.product.metadata` and
 * `detail.delivered_quantity` by default, `*fulfillments` adds the delivery days.
 */
export async function listWarranty(locale: Locale, path: string): Promise<WarrantyRow[]> {
  const delivered = (await listOrders(locale, path)).filter((o) => o.status === "delivered");
  return signedIn(locale, path, async () => {
    const headers = await backendClientHeaders();
    const rows: WarrantyRow[] = [];
    for (let i = 0; i < delivered.length; i += WARRANTY_BATCH) {
      const orders = await Promise.all(
        delivered.slice(i, i + WARRANTY_BATCH).map(async ({ id }) => {
          const { order } = await medusa().store.order.retrieve(
            id,
            { fields: "*fulfillments" },
            headers,
          );
          return order;
        }),
      );
      rows.push(...orders.flatMap((o) => warrantyRows(o as WarrantyOrder)));
    }
    return rows;
  });
}

export interface OrderDetail {
  order: HttpTypes.StoreOrder;
  tracking: Tracking;
}

/**
 * One of the customer's own orders with its tracking (#238). The tracking route (#624) answers 404
 * for anyone else's order and is asked first: core's GET /store/orders/:id shows an order to
 * whoever has its id.
 */
export async function getOrderDetail(
  locale: Locale,
  path: string,
  id: string,
): Promise<OrderDetail> {
  if (!/^[\w-]{1,64}$/.test(id)) notFound();
  return signedIn(locale, path, async () => {
    const headers = await backendClientHeaders();
    try {
      const { order: tracking } = await medusa().client.fetch<{ order: Tracking }>(
        `/store/orders/${id}/tracking`,
        { method: "GET", headers },
      );
      // The store endpoint returns `items.variant.product` (with metadata) by default, which
      // carries the warranty months; ORDER_FIELDS adds the payments and the coupon.
      const { order } = await medusa().store.order.retrieve(id, { fields: ORDER_FIELDS }, headers);
      return { order, tracking };
    } catch (err) {
      if (err instanceof FetchError && err.status === 404) notFound();
      throw err;
    }
  });
}
