import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { withOrderMetadataLock } from "./order-metadata";
import { openOrderChange } from "./order-return";

// Order route guards from the issue 1554 and issue 230 security reviews.

/** Released after this long even if the handler never answers. */
const MAX_HOLD_MS = 60_000;

/** The order a request acts on, or undefined (unknown, or not named): the route then answers. */
type OrderIdOf = (req: MedusaRequest) => string | undefined | Promise<string | undefined>;

export const orderInPath: OrderIdOf = (req) => req.params.id;

export const orderInBody: OrderIdOf = (req) => {
  const id = (req.body as { order_id?: unknown } | undefined)?.order_id;
  return typeof id === "string" && id ? id : undefined;
};

const read = async (req: MedusaRequest, entity: string, field: string) =>
  (
    await req.scope
      .resolve(ContainerRegistrationKeys.QUERY)
      .graph({ entity, fields: [field], filters: { id: req.params.id! } })
  ).data[0] as unknown;

export const orderOfReturn: OrderIdOf = async (req) =>
  ((await read(req, "return", "order_id")) as { order_id?: string } | undefined)?.order_id;

export const orderOfPayment: OrderIdOf = async (req) =>
  (
    (await read(req, "payment", "payment_collection.order.id")) as
      { payment_collection?: { order?: { id: string } | null } | null } | undefined
  )?.payment_collection?.order?.id;

/**
 * Holds the order's one lock (`orderMetadataLockKey`, the one the customer cancel, the customer
 * return request and the packed milestone take) until the core handler has answered. On:
 * - creating a fulfilment: not between the customer cancel's check and its cancel (L1);
 * - everything that BEGINS an order change (edit, return, receiving a return, claim, exchange,
 *   transfer): core checks for an open change and then writes without a lock, so two at once
 *   could both open and one confirm the other (security review of PR 1680);
 * - payment capture: core's cancel would refund a capture that lands during a customer's cancel;
 * - refunds, credit lines, the staff cancel and the transfer to a guest, with `refuseOpenChange`
 *   after it.
 * A request takes this key once, and after any stock lock (`holdStockLock` runs first); the core
 * handlers behind it never take it. `execute` renews the lock while a slow gateway answers.
 */
export function holdOrderLock(orderIdOf: OrderIdOf) {
  return async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    let entered = false;
    try {
      const orderId = await orderIdOf(req);
      if (!orderId) return next();
      res.locals.lockedOrderId = orderId;
      await withOrderMetadataLock(
        req.scope,
        orderId,
        () =>
          new Promise<void>((resolve) => {
            entered = true;
            const cap = setTimeout(resolve, MAX_HOLD_MS);
            cap.unref();
            const end = res.end.bind(res) as (...args: unknown[]) => MedusaResponse;
            res.end = ((...args: unknown[]) => {
              const out = end(...args);
              clearTimeout(cap);
              resolve();
              return out;
            }) as typeof res.end;
            next();
          }),
      );
    } catch (err) {
      if (!entered) next(err);
    }
  };
}

/**
 * After `holdOrderLock` on the core routes that write a refund, a credit line, a cancel or a guest
 * transfer: 409 while a change is open on the order. Core saves the refund (or cancels the unpaid
 * payment) first and only then refuses its own order change, with no undo: staff see an error,
 * the refund row stays and a retry records a second one (security review of PR 1680).
 */
export async function refuseOpenChange(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const orderId = res.locals.lockedOrderId as string | undefined;
  if (!orderId || !(await openOrderChange(req.scope, orderId))) return next();
  res.status(409).json({
    type: "not_allowed",
    code: "order_change_open",
    message:
      "Confirm or cancel the open return or change first. / এই অর্ডারে একটি রিটার্ন বা পরিবর্তন এখনো চলমান। আগে সেটি কনফার্ম বা বাতিল করুন।",
  });
}

/**
 * POST /admin/orders/:id/payment-sessions/authorize {payment_session_id}: 404 unless the session
 * belongs to the order in the path. Core never compares them, so the order's lock, and a location
 * manager's scope, would be checked on one order while another one's payment is written.
 */
export async function requireSessionOfOrder(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const id = (req.body as { payment_session_id?: unknown } | undefined)?.payment_session_id;
  if (typeof id !== "string" || !id) return next(); // core's body check answers
  const { data } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "payment_session",
    fields: ["payment_collection.order.id"],
    filters: { id },
  });
  const session = data[0] as unknown as
    { payment_collection?: { order?: { id: string } | null } | null } | undefined;
  if (session?.payment_collection?.order?.id === req.params.id) return next();
  res.status(404).json({ type: "not_found", message: "This order has no such payment session" });
}

/**
 * Core store routes our storefront never uses that act on an order by id alone (security review
 * H1): order transfer (`POST /store/orders/:id/transfer/*` needs only some signed-in customer and
 * answers with the whole order) and returns (`POST /store/returns`, no sign-in at all). An order
 * id is no secret (the guest lookup hands it out while the order can be cancelled), so both
 * answer 404 as if they did not exist.
 */
export function refuseUnusedOrderRoute(_req: MedusaRequest, res: MedusaResponse) {
  res.status(404).json({ type: "not_found", message: "Not found" });
}
