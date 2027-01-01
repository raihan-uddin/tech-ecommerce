import "server-only";
import { FetchError } from "@medusajs/js-sdk";
import type { HttpTypes } from "@medusajs/types";
import { cookies } from "next/headers";
import { currentCustomer } from "./account.ts";
import { backendClientHeaders } from "./backend-headers.ts";
import { onlinePaymentCode, type OnlinePaymentCode } from "./checkout.ts";
import { medusa } from "./medusa.ts";
import { isId } from "./id.ts";
import { withReadLimit } from "./read-limit.ts";
import { isMedusaUnavailable } from "./unavailable.ts";

// The order just placed, for the confirmation page (#233). Guests have no account at launch, so
// the order id travels in an httpOnly cookie set by placeOrder, never in the URL: nobody can open
// someone else's confirmation by changing a number. Value:
// "<order id>:<delivery|pickup>:<token>", plus ":account" when it was placed signed in: that order
// is shown only while a customer is signed in, however the session ended. ":returned" is a
// customer's order whose session ended at the gateway: shown without a session. Both go when
// somebody signs in (lib/auth-session.ts); a guest's own order stays.
// The backend shows a guest's order only with the token it handed out when the cart was
// completed (security review L3, apps/backend src/lib/order-access.ts).

export const ORDER_COOKIE = "tn_order";

/** "delivery" | "pickup" while the shopper is at a gateway, for the confirmation page. */
export const PAY_COOKIE = "tn_pay";

export const orderCookieValue = (
  orderId: string,
  pickup: boolean,
  token: string | null,
  mark: "account" | "returned" | null,
) =>
  `${orderId}:${pickup ? "pickup" : "delivery"}${token ? `:${token}` : ""}${mark ? `:${mark}` : ""}`;

export function parseOrderCookie(raw: string | undefined) {
  const m = raw
    ? /^([\w-]+):(delivery|pickup)(?::([0-9a-f]{32}))?(?::(account|returned))?$/.exec(raw)
    : null;
  return m && isId(m[1])
    ? {
        orderId: m[1]!,
        pickup: m[2] === "pickup",
        token: m[3] ?? null,
        mark: (m[4] ?? null) as "account" | "returned" | null,
      }
    : null;
}

/**
 * `order: null`: the order was placed (its cookie is only set after that), but the backend cannot
 * show it right now (issue 2109).
 */
export type PlacedOrder = { order: HttpTypes.StoreOrder | null; pickup: boolean };

/**
 * The confirmation page waits this long for the order it was just told about, then says "your
 * order was placed" and asks again by itself. Shorter than the pages' read limit: a shopper who
 * waits longer, or reads "try again", may order a second time.
 */
export const PLACED_READ_LIMIT_MS = 5000;

/** The backend gave no answer, or failed: says nothing about the order. */
const noAnswer = (err: unknown) =>
  err instanceof TypeError ||
  isMedusaUnavailable(err) ||
  (err instanceof FetchError && (err.status ?? 500) >= 500);

/**
 * What the order pages read beyond Medusa's default store order fields, all on its allowed list
 * (allowedStoreOrderExtraFields): the owner (invoice link), the payments (paid online, and through
 * which gateway) and the coupon (issue 917: `item_discount_total`, the promotion's code).
 */
export const ORDER_FIELDS =
  "+customer_id,*payment_collections.payments,+item_discount_total,+promotions.id,+promotions.code,+promotions.is_automatic";

/** The online gateway the order was paid through (#491), if any. */
export const onlinePayment = (order: HttpTypes.StoreOrder): OnlinePaymentCode | undefined =>
  (order.payment_collections ?? [])
    .flatMap((c) => c.payments ?? [])
    .map((p) => onlinePaymentCode(p.provider_id))
    .find(Boolean);

/** Paid through an online gateway (#491): nothing is left to pay on delivery or at the showroom. */
export const paidOnline = (order: HttpTypes.StoreOrder) => !!onlinePayment(order);

/** Something was missing when the paid order was placed (issue 1820): staff call the customer. */
export const stockShort = (order: HttpTypes.StoreOrder) => order.metadata?.stock_short === true;

export async function getPlacedOrder(): Promise<PlacedOrder | null> {
  const placed = parseOrderCookie((await cookies()).get(ORDER_COOKIE)?.value);
  if (!placed) return null;
  return withReadLimit(PLACED_READ_LIMIT_MS, async () => {
    // Placed signed in and nobody is now. A failed lookup says nothing: the order is still shown.
    if (placed.mark === "account" && (await currentCustomer().catch(() => undefined)) === null)
      return null;
    try {
      const headers = {
        ...(await backendClientHeaders()),
        ...(placed.token ? { "x-order-token": placed.token } : {}),
      };
      const { order } = await medusa().store.order.retrieve(
        placed.orderId,
        { fields: ORDER_FIELDS },
        headers,
      );
      return { order, pickup: placed.pickup };
    } catch (err) {
      if (err instanceof FetchError && err.status === 404) return null;
      if (noAnswer(err)) {
        // Any failure to reach the backend counts, so it is on record what it was.
        console.error("placed order: not read, the page says its details follow", err);
        return { order: null, pickup: placed.pickup };
      }
      throw err;
    }
  });
}
