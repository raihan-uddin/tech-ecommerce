import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import type { HttpTypes } from "@medusajs/types";
import { cookies } from "next/headers";
import { backendClientHeaders } from "./backend-headers.ts";
import { onlinePaymentCode } from "./checkout.ts";
import { medusa } from "./medusa.ts";

// The order just placed, for the confirmation page (#233). Guests have no account at launch, so
// the order id travels in an httpOnly cookie set by placeOrder, never in the URL: nobody can open
// someone else's confirmation by changing a number. Value: "<order id>:<delivery|pickup>".

export const ORDER_COOKIE = "tn_order";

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
  const raw = (await cookies()).get(ORDER_COOKIE)?.value;
  const m = raw ? /^([\w-]+):(delivery|pickup)$/.exec(raw) : null;
  if (!m) return null;
  try {
    const { order } = await medusa().store.order.retrieve(m[1]!, {}, await backendClientHeaders());
    return { order, pickup: m[2] === "pickup" };
  } catch (err) {
    if (err instanceof FetchError && err.status === 404) return null;
    throw err;
  }
}
