import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { refuseCart } from "../cart-owner";
import { rateLimit } from "../rate-limit";
import {
  hasFailedPayment,
  hasWaitingPayment,
  reopenFailedPayment,
  reopenInTurn,
} from "./failed-payment";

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

/**
 * "Was it paid?" of a cart that waits for its gateway (issue 2270): the shopper's page asks by
 * itself, up to 9 times in 40 seconds, and its button asks again. Both complete the cart, so they
 * share this count. Who waits a minute between two rounds, as the page says, never reaches it. The
 * payment is not touched by a refusal: the next question after the window places the order. Per
 * address it is wide, because shoppers on mobile data share one, and starting payments is limited;
 * a cart over its own limit does not count there.
 */
const paymentCheckLimit = rateLimit({
  name: "payment-check",
  windowSec: 300,
  perIp: 600,
  perIdentifier: 30,
  identifiers: (req) => [req.params.id],
  identifiersFirst: true,
});

/** Within the limit, asks about the failed payment of a cart, if it has one (cash never waits). */
async function askFirst(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
  cartId: string,
  reopen: typeof reopenFailedPayment,
  then: (reopened: boolean) => void,
) {
  if (!(await hasFailedPayment(req.scope, cartId))) return next();
  (req as Asked).failedPaymentCart = cartId;
  await failedPaymentLimit(req, res, (err?: unknown) => {
    if (err) return next(err);
    reopen(req.scope, cartId).then(then).catch(next);
  });
}

/**
 * Before POST /store/carts/:id/complete, and before the cart's owner is checked (that check takes
 * the turn again). A payment that is open when the request arrives there is completed, not refused,
 * within `paymentCheckLimit`.
 */
export async function reopenBeforeComplete(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  if (req.method !== "POST") return next();
  try {
    if (await hasWaitingPayment(req.scope, req.params.id!)) {
      return await paymentCheckLimit(req, res, next);
    }
    await askFirst(req, res, next, req.params.id!, reopenInTurn, () => next());
  } catch (err) {
    next(err);
  }
}

/**
 * Before a payment of any kind starts, cash too (POST /store/payment-collections/:id/payment-sessions):
 * the new one would replace the failed one. `collectionOwnerGuard` ran before it, so the request
 * holds the cart's turn. 409 `cart_payment_open` when that one is open again.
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
    await askFirst(req, res, next, cartId, reopenFailedPayment, (reopened) =>
      reopened ? refuseCart(res, cartId, "open") : next(),
    );
  } catch (err) {
    next(err);
  }
}
