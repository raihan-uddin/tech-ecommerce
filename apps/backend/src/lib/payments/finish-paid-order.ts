import type { MedusaContainer } from "@medusajs/framework/types";

// An order that exists while its online payment is still open (issue 2119): the checkout stopped
// after it made the order and before it saved the payment. One repair for everybody who finds it:
// the customer's next try, the gateway's message, the job for unfinished orders and the payment
// check (issue 521).

/**
 * - `no_order`: the cart has no order. Nothing was asked; complete the cart as usual.
 * - `repaired`: paid. The payment is saved, the order counts it, and `order.placed` is sent.
 * - `complete`: the order had this payment already. Nothing to do.
 * - `not_paid`: the gateway says so. Nothing changed; it may still be paid.
 * - `unclear`: no clear answer, or the cart is in use. Nothing changed; ask again later.
 * - `not_for_order`: this money cannot belong to that order: it is paid in another way, cancelled,
 *   or costs something else. Only here "refund needed" is right, and only if the money arrived:
 *   this result does not say that it did.
 * - `staff`: a person decides. The order may need this money, so never "refund needed". Also for a
 *   payment that failed at first (session `error`) and one that staff were told about before.
 */
export type PaidOrderResult =
  "no_order" | "repaired" | "complete" | "not_paid" | "unclear" | "not_for_order" | "staff";

/**
 * Asks the gateway about the open payment of a cart that has an order, and finishes the order when
 * it is paid with our reference, amount and currency. Only a question to the gateway: money is
 * never taken, sent back or cancelled here. A cash order is never finished.
 *
 * `sessionId`: the payment the caller asks for ("payses_…"), also one that is no longer on the cart.
 * Without it: the cart's one open online payment.
 *
 * Takes the cart's lock: the caller must not hold it. Safe to call again and from two places at
 * once. Throws only when the database fails; call it again then, and tell staff nothing yet.
 */
export async function finishPaidOrder(
  _container: MedusaContainer,
  _payment: { cartId: string; sessionId?: string },
): Promise<PaidOrderResult> {
  throw new Error("not built yet (issue 2119)");
}
