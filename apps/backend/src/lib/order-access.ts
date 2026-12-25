import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type {
  AuthenticatedMedusaRequest,
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { orderProgress } from "./unfinished-orders";

// Core GET /store/orders/:id shows the whole order (name, phone, address, email) to anyone who
// has its id (security review L3). It now answers only the signed-in customer the order belongs
// to, or whoever presents the order's token: a keyed hash of the order id that the backend hands
// out once, with the order, when the cart is completed. The storefront keeps it in the httpOnly
// order cookie for the confirmation page (apps/storefront src/lib/order.ts).

export const ORDER_TOKEN_HEADER = "x-order-token";

/** The confirmation opens for 24 hours after the order: how long its cart hands out the token. */
export const CONFIRMATION_HOURS = 24;

let key: Buffer | undefined;
/** Derived from COOKIE_SECRET (required in production by medusa-config.ts). */
const secret = () =>
  (key ??= createHash("sha256")
    .update(`technova:order-token:${process.env.COOKIE_SECRET || "local-dev-only"}`)
    .digest());

/** The order's token: 32 hex characters, the same every time for one order. */
export function orderToken(orderId: string): string {
  return createHmac("sha256", secret()).update(orderId).digest("hex").slice(0, 32);
}

export function validOrderToken(orderId: string, token: unknown): boolean {
  if (typeof token !== "string" || !/^[0-9a-f]{32}$/.test(token)) return false;
  return timingSafeEqual(Buffer.from(orderToken(orderId)), Buffer.from(token));
}

// Guest cancel (issue 1554): a guest who passed the order lookup (order number + phone) gets a
// short-lived token that only cancels that order: it opens no order data. `<expiry>.<hmac>`.
// The MAC covers the order's `updated_at`, so any change to the order (packed, a staff note, a
// payment) ends the token: the guest looks the order up again (security review L2).
export const ORDER_CANCEL_TOKEN_HEADER = "x-order-cancel-token";
export const ORDER_CANCEL_TOKEN_TTL_SEC = 30 * 60;

const stamp = (updatedAt: string | Date) => new Date(updatedAt).toISOString();
const cancelMac = (orderId: string, updatedAt: string | Date, exp: number) =>
  createHmac("sha256", secret())
    .update(`cancel:${orderId}:${stamp(updatedAt)}:${exp}`)
    .digest("hex")
    .slice(0, 32);

export function orderCancelToken(
  orderId: string,
  updatedAt: string | Date,
  now = Date.now(),
): string {
  const exp = Math.floor(now / 1000) + ORDER_CANCEL_TOKEN_TTL_SEC;
  return `${exp}.${cancelMac(orderId, updatedAt, exp)}`;
}

export function validOrderCancelToken(
  orderId: string,
  updatedAt: string | Date,
  token: unknown,
  now = Date.now(),
) {
  if (typeof token !== "string") return false;
  const m = /^(\d{1,12})\.([0-9a-f]{32})$/.exec(token);
  if (!m) return false;
  const exp = Number(m[1]);
  if (exp * 1000 <= now) return false;
  return timingSafeEqual(Buffer.from(cancelMac(orderId, updatedAt, exp)), Buffer.from(m[2]!));
}

/**
 * POST /store/carts/:id/complete: adds `order_token` next to the order (also when a completed
 * cart is completed again, which returns the same order). Whoever can complete the cart could
 * already read the order in that answer. `order_progress` comes with an order that has no payment
 * record: the shop must not show it as placed (issue 1976).
 */
export function addOrderToken(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const b = body as { type?: unknown; order?: { id?: unknown } } | null;
    // The cart points to an order that does not exist (issue 2119): nothing was placed.
    if (b?.type === "order" && typeof b.order?.id !== "string") {
      return json({ ...b, order_progress: "unfinished" });
    }
    if (b?.type === "order" && typeof b.order?.id === "string") {
      const answer = { ...b, order_token: orderToken(b.order.id) };
      void orderProgress(req.scope, b.order.id).then(
        (p) => json(p === "finished" ? answer : { ...answer, order_progress: p }),
        // The order is there; only this look at it failed.
        () => json(answer),
      );
      return res;
    }
    return json(body);
  };
  next();
}

/** GET /store/orders/:id: the order's customer (signed in) or its token; anyone else gets 404. */
export async function ownOrderOnly(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    const id = req.params.id!;
    if (validOrderToken(id, req.get(ORDER_TOKEN_HEADER))) return next();
    const actor = (req as AuthenticatedMedusaRequest).auth_context?.actor_id;
    if (actor) {
      const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "order",
        fields: ["customer_id"],
        filters: { id },
      });
      if ((data[0] as { customer_id?: string | null } | undefined)?.customer_id === actor) {
        return next();
      }
    }
    res.status(404).json({ type: "not_found", message: `Order with id: ${id} was not found` });
  } catch (err) {
    next(err);
  }
}
