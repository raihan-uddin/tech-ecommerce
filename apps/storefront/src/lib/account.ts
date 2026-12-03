import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import type { HttpTypes } from "@medusajs/types";
import { cookies } from "next/headers";
import { AUTH_COOKIE, backendClientHeaders } from "./backend-headers.ts";
import { medusa } from "./medusa.ts";

/**
 * The signed-in customer (session cookie → GET /store/customers/me), or null when there is no
 * session or the backend no longer accepts it (expired, password changed). Other failures throw.
 */
export async function currentCustomer(): Promise<HttpTypes.StoreCustomer | null> {
  if (!(await cookies()).has(AUTH_COOKIE)) return null;
  try {
    const { customer } = await medusa().store.customer.retrieve(
      { fields: "id,first_name,last_name,phone,email" },
      await backendClientHeaders(),
    );
    return customer;
  } catch (err) {
    if (err instanceof FetchError && (err.status === 401 || err.status === 403)) return null;
    throw err;
  }
}
