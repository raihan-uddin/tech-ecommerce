import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { refuseCart } from "../cart-owner";
import { rateLimit } from "../rate-limit";
import { hasFailedPayment, reopenFailedPayment } from "./failed-payment";

/** The cart that is asked about: one limit for it, whichever route asks. */
type Asked = MedusaRequest & { failedPaymentCart?: string };

/** Each question asks the gateway. Over the limit the request is refused, never the question. */
const failedPaymentLimit = rateLimit({
  name: "failed-payment",
  windowSec: 900,
  perIp: 120,
  perIdentifier: 30,
  identifiers: (req) => [(req as Asked).failedPaymentCart],
});

/** Asks the gateway about the failed payment of a cart, if it has one; `then(true)`: open again. */
async function askFirst(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
  cartId: string,
  then: (reopened: boolean) => void,
) {
  if (!(await hasFailedPayment(req.scope, cartId))) return next();
  (req as Asked).failedPaymentCart = cartId;
  await failedPaymentLimit(req, res, (err?: unknown) => {
    if (err) return next(err);
    reopenFailedPayment(req.scope, cartId).then(then).catch(next);
  });
}

/** Before POST /store/carts/:id/complete, and before the cart's owner is checked. */
export async function reopenBeforeComplete(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (req.method !== "POST") return next();
  try {
    await askFirst(req, res, next, req.params.id!, () => next());
  } catch (err) {
    next(err);
  }
}

/**
 * Before a payment of any kind starts, cash too (POST /store/payment-collections/:id/payment-sessions):
 * the new one would replace the failed one. 409 `cart_payment_open` when that one is open again.
 */
export async function askBeforePaymentStart(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  try {
    const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "payment_collection",
      fields: ["cart.id"],
      filters: { id: req.params.id! },
    });
    const cartId = (data[0] as { cart?: { id?: string } | null } | undefined)?.cart?.id;
    if (!cartId) return next();
    await askFirst(req, res, next, cartId, (reopened) =>
      reopened ? refuseCart(res, cartId, "open") : next(),
    );
  } catch (err) {
    next(err);
  }
}
