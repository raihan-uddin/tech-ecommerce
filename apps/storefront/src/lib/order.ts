import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import type { HttpTypes } from "@medusajs/types";
import { cookies } from "next/headers";
import { backendClientHeaders } from "./backend-headers.ts";
import { onlinePaymentCode } from "./checkout.ts";
import { medusa } from "./medusa.ts";

// The order just placed, for the confirmation page (#233). Guests have no account at launch, so
// the order id travels in an httpOnly cookie set by placeOrder, never in the URL: nobody can open
// someone else's confirmation by changing a number. Value: "<order id>:<delivery|pickup>:<token>".
// The backend shows a guest's order only with the token it handed out when the cart was
// completed (security review L3, apps/backend src/lib/order-access.ts).

export const ORDER_COOKIE = "tn_order";

export const orderCookieValue = (orderId: string, pickup: boolean, token: string | null) =>
  `${orderId}:${pickup ? "pickup" : "delivery"}${token ? `:${token}` : ""}`;

export function parseOrderCookie(raw: string | undefined) {
  const m = raw ? /^([\w-]+):(delivery|pickup)(?::([0-9a-f]{32}))?$/.exec(raw) : null;
  return m ? { orderId: m[1]!, pickup: m[2] === "pickup", token: m[3] ?? null } : null;
}

export interface PlacedOrder {
  order: HttpTypes.StoreOrder;
  pickup: boolean;
}

/** Paid through an online gateway (#491): nothing is left to pay on delivery or at the showroom. */
export const paidOnline = (order: HttpTypes.StoreOrder) =>
  (order.payment_collections ?? []).some((c) =>
    (c.payments ?? []).some((p) => !!onlinePaymentCode(p.provider_id)),
  );

export async function getPlacedOrder(): Promise<PlacedOrder | null> {
  const placed = parseOrderCookie((await cookies()).get(ORDER_COOKIE)?.value);
  if (!placed) return null;
  try {
    const headers = {
      ...(await backendClientHeaders()),
      ...(placed.token ? { "x-order-token": placed.token } : {}),
    };
    const { order } = await medusa().store.order.retrieve(placed.orderId, {}, headers);
    return { order, pickup: placed.pickup };
  } catch (err) {
    if (err instanceof FetchError && err.status === 404) return null;
    throw err;
  }
}
