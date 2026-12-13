import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import {
  listWishlist,
  unwatchWishlistPrice,
  watchWishlistPrice,
} from "../../../../../../../lib/wishlist";

export const StoreWatchWishlistPrice = z
  .object({ locale: z.enum(["en", "bn"]).default("en") })
  .strict();

/**
 * POST /store/customers/me/wishlist/:variant_id/price-alert {locale?}: the item's price-drop
 * switch on (issue 196): a price alert at today's price minus ৳1, sent to the account's email.
 * Signed in only; no bot check (an account action, rate-limited per customer). Answers with the
 * whole list.
 */
export async function POST(
  req: AuthenticatedMedusaRequest<z.infer<typeof StoreWatchWishlistPrice>>,
  res: MedusaResponse,
) {
  const customerId = req.auth_context.actor_id;
  await watchWishlistPrice(req.scope, customerId, req.params.variant_id!, req.validatedBody.locale);
  res.json({ items: await listWishlist(req.scope, customerId) });
}

/** DELETE …/price-alert: the switch off (the waiting alert is cancelled). Answers with the list. */
export async function DELETE(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const customerId = req.auth_context.actor_id;
  await unwatchWishlistPrice(req.scope, customerId, req.params.variant_id!);
  res.json({ items: await listWishlist(req.scope, customerId) });
}
