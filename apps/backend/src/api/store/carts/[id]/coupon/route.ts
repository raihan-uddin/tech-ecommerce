import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  PromotionActions,
} from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import { updateCartPromotionsWorkflow } from "@medusajs/medusa/core-flows";
import {
  couponBlock,
  couponNeedsCustomer,
  couponProblem,
  couponRefusal,
  findCoupon,
  type ApplyCouponBody,
} from "../../../../../lib/coupon";
import { removePaymentFee } from "../../../../../lib/payments/payment-fee";

type CartRow = {
  customer?: { has_account?: boolean } | null;
  email?: string | null;
  completed_at?: string | Date | null;
  promotions?: ({ code?: string | null; is_automatic?: boolean } | null)[] | null;
  items?: Parameters<typeof couponRefusal>[1] | null;
};

/** The open cart's coupon codes (automatic promotions are not coupons) and its lines. */
async function openCart(req: MedusaRequest) {
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "cart",
    fields: [
      "completed_at",
      "customer.has_account",
      "email",
      "promotions.code",
      "promotions.is_automatic",
      "items.metadata",
      "items.original_total",
      "items.quantity",
      "items.product.id",
      "items.product.collection_id",
      "items.product.type_id",
      "items.product.categories.id",
      "items.product.tags.id",
      "items.is_discountable",
    ],
    filters: { id: req.params.id! },
  });
  const cart = data[0] as CartRow | undefined;
  if (!cart || cart.completed_at) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Cart not found");
  }
  const codes = (cart.promotions ?? []).flatMap((p) =>
    p?.code && !p.is_automatic ? [p.code] : [],
  );
  return { codes, items: cart.items ?? [], customer: cart.customer, email: cart.email };
}

/**
 * The read, check and write of one cart's coupon run one at a time (security review M1):
 * without this, two codes sent at the same moment both see an empty cart and both are added.
 */
const oneAtATime = <T>(req: MedusaRequest, fn: () => Promise<T>) =>
  req.scope.resolve(Modules.LOCKING).execute(`coupon:${req.params.id!}`, fn, { timeout: 10 });

/**
 * POST /store/carts/:id/coupon `{ code }` (issue 912): puts a coupon on the cart. Medusa's
 * promotion module decides whether it applies and computes the discount; nothing else in the
 * request is read. One coupon per cart. Rate limited on refusals (api/middlewares.ts).
 *
 * 200 `{ coupon: { code } }` (the code as staff wrote it); read the cart again for the totals.
 * 400 `{ type, code, message, minimum? }` with `code` one of `coupon_invalid` (unknown or not
 * live), `coupon_expired`, `coupon_min_spend` (+ `minimum` in taka), `coupon_not_applicable`,
 * `coupon_quotation` (only products of an accepted quotation, issue 2054), `coupon_buy_get` (a
 * "Buy X Get Y" code, and not all its products are in the cart), `coupon_login` (limited per
 * customer and the cart is a guest's, or per email and it has none), `coupon_already_applied`.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ApplyCouponBody>>,
  res: MedusaResponse,
) {
  await oneAtATime(req, () => apply(req, res));
}

async function apply(req: MedusaRequest<z.infer<typeof ApplyCouponBody>>, res: MedusaResponse) {
  const cartId = req.params.id!;
  const cart = await openCart(req);
  const promotion = await findCoupon(req.scope, req.validatedBody.code);
  const block = couponBlock(promotion);
  if (block || !promotion) {
    res.status(400).json(couponProblem(block ?? "coupon_invalid"));
    return;
  }
  if (cart.codes.includes(promotion.code)) {
    res.json({ coupon: { code: promotion.code } });
    return;
  }
  if (cart.codes.length) {
    res.status(400).json(couponProblem("coupon_already_applied"));
    return;
  }
  if (couponNeedsCustomer(promotion, cart)) {
    res.status(400).json(couponProblem("coupon_login"));
    return;
  }
  // The online-payment fee is a percent of the total: it goes now and comes back, recomputed,
  // with the next payment session (as on every other cart change).
  await removePaymentFee(req.scope, cartId);
  await updateCartPromotionsWorkflow(req.scope).run({
    input: {
      cart_id: cartId,
      promo_codes: [promotion.code],
      action: PromotionActions.ADD,
      force_refresh_payment_collection: true,
    },
  });
  const after = await openCart(req);
  if (!after.codes.includes(promotion.code)) {
    const { problem, minimum } = couponRefusal(promotion, after.items);
    res.status(400).json(couponProblem(problem, minimum));
    return;
  }
  res.json({ coupon: { code: promotion.code } });
}

/** DELETE /store/carts/:id/coupon: takes the coupon off the cart. 200 `{ coupon: null }`. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  const cartId = req.params.id!;
  await oneAtATime(req, async () => {
    const cart = await openCart(req);
    if (!cart.codes.length) return;
    await removePaymentFee(req.scope, cartId);
    await updateCartPromotionsWorkflow(req.scope).run({
      input: {
        cart_id: cartId,
        promo_codes: cart.codes,
        action: PromotionActions.REMOVE,
        force_refresh_payment_collection: true,
      },
    });
  });
  res.json({ coupon: null });
}
