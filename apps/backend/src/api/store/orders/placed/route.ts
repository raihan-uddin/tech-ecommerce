import type {
  AuthenticatedMedusaRequest,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { normalizeBdMobile } from "../../../../lib/bd-mobile";
import { fulfilmentType } from "../../../../lib/email/order-emails";
import { orderToken } from "../../../../lib/order-access";

/** Loose on purpose: a value that cannot match gets the same 404 as a wrong one. */
export const PlacedOrderBody = z.object({
  cart_id: z.string().max(80),
  phone: z.string().max(40),
});

/** The cart and the phone of a body that may hold anything: also what the rate limits count. */
export function placedInput(body: unknown): { cartId: string | null; phone: string | null } {
  const { cart_id, phone } = (body ?? {}) as Partial<Record<"cart_id" | "phone", unknown>>;
  return {
    cartId: typeof cart_id === "string" ? cart_id.trim() || null : null,
    phone: typeof phone === "string" ? normalizeBdMobile(phone) : null,
  };
}

/** The shopper presses "Place order" again within minutes; an old cart id opens nothing. */
export const PLACED_MAX_AGE_HOURS = 24;

/** An id no order has. */
const NO_ORDER = "-";

type Row = {
  id: string;
  customer_id: string | null;
  customer?: { has_account?: boolean } | null;
  shipping_address?: { phone?: string | null } | null;
  shipping_methods?: { shipping_option_id?: string | null }[];
};

/**
 * POST /store/orders/placed {cart_id, phone}: the order that was placed from this browser's cart,
 * when the answer to "Place order" was lost on its way (issue 1847). It only reads: no order, no
 * email, no payment. Rate-limited in middlewares.ts.
 *
 * - An order of a registered customer opens only for that customer, signed in. A guest's order
 *   opens with the phone given at checkout: the cart id alone opens nothing.
 * - One answer for everything else (unknown cart, a cart without an order, wrong phone, another
 *   customer's order, an order older than PLACED_MAX_AGE_HOURS): 404, after the same queries.
 * - The answer holds what the browser would have got from completing the cart: the order's id, the
 *   token that opens its confirmation page, and whether it is picked up. That page reads the
 *   payment from the order itself.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  const { cartId, phone } = placedInput(req.validatedBody);
  const actor = (req as AuthenticatedMedusaRequest).auth_context?.actor_id;
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data: links } = await query.graph({
    entity: "order_cart",
    fields: ["order_id"],
    filters: { cart_id: cartId ?? NO_ORDER },
  });
  const { data } = await query.graph({
    entity: "order",
    fields: [
      "id",
      "customer_id",
      "customer.has_account",
      "shipping_address.phone",
      "shipping_methods.shipping_option_id",
    ],
    filters: {
      id: (links[0] as { order_id?: string } | undefined)?.order_id ?? NO_ORDER,
      created_at: { $gte: new Date(Date.now() - PLACED_MAX_AGE_HOURS * 3_600_000) },
    },
  });
  const order = (data as unknown as Row[])[0];
  const own = order?.customer?.has_account
    ? !!actor && order.customer_id === actor
    : !!phone && normalizeBdMobile(order?.shipping_address?.phone ?? "") === phone;
  if (!order || !own) {
    res.status(404).json({ type: "not_found", message: "Order not found" });
    return;
  }
  const pickup = (await fulfilmentType(req.scope, order)) === "pickup";
  res.json({ order_id: order.id, order_token: orderToken(order.id), pickup });
}
