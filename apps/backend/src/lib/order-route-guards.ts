import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { withOrderMetadataLock } from "./order-metadata";

// Order route guards from the issue 1554 security review.

/** Released after this long even if the handler never answers. */
const MAX_HOLD_MS = 60_000;

/** The order a request acts on, or undefined (unknown, or not named): the route then answers. */
type OrderIdOf = (req: MedusaRequest) => string | undefined | Promise<string | undefined>;

export const orderInPath: OrderIdOf = (req) => req.params.id;

const read = async (req: MedusaRequest, entity: string, field: string) =>
  (
    await req.scope
      .resolve(ContainerRegistrationKeys.QUERY)
      .graph({ entity, fields: [field], filters: { id: req.params.id! } })
  ).data[0] as unknown;

export const orderOfPayment: OrderIdOf = async (req) =>
  (
    (await read(req, "payment", "payment_collection.order.id")) as
      { payment_collection?: { order?: { id: string } | null } | null } | undefined
  )?.payment_collection?.order?.id;

export const orderOfPaymentCollection: OrderIdOf = async (req) =>
  (
    (await read(req, "payment_collection", "order.id")) as
      { order?: { id: string } | null } | undefined
  )?.order?.id;

/**
 * Holds the order's one lock (`orderMetadataLockKey`, the one the customer cancel and the packed
 * milestone take) until the core handler has answered. On:
 * - creating a fulfilment: not between the customer cancel's check and its cancel (L1);
 * - the staff cancel, refunds and marking a collection as paid: none starts while another runs,
 *   so no money is taken between the cancel's check and its end.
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
 * Core store routes our storefront never uses that act on an order by id alone (security review
 * H1): order transfer (`POST /store/orders/:id/transfer/*` needs only some signed-in customer and
 * answers with the whole order) and returns (`POST /store/returns`, no sign-in at all). An order
 * id is no secret (the guest lookup hands it out while the order can be cancelled), so both
 * answer 404 as if they did not exist.
 */
export function refuseUnusedOrderRoute(_req: MedusaRequest, res: MedusaResponse) {
  res.status(404).json({ type: "not_found", message: "Not found" });
}
