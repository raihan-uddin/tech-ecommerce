import { randomUUID } from "node:crypto";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { refuseHandShipping } from "./courier-api/booking";
import { orderMetadataLockKey } from "./order-metadata";

// Order route guards from the issue 1554 security review.

const LOCK_WAIT_MS = 10_000;
const LOCK_EXPIRE_SECONDS = 30;

/** Fulfilment metadata only the server writes (the parcel's cash and its courier booking). */
const SERVER_PARCEL_KEYS = ["cod_amount", "courier_booking", "courier_booking_pending"];

/** The core routes that create a fulfilment take any `metadata`: those keys are dropped from it. */
export function dropServerParcelKeys(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  // The core handler reads `validatedBody`, already filled from the body when this runs.
  for (const body of [req.body, req.validatedBody] as ({ metadata?: unknown } | undefined)[]) {
    const meta = body?.metadata;
    if (!meta || typeof meta !== "object") continue;
    for (const key of SERVER_PARCEL_KEYS) delete (meta as Record<string, unknown>)[key];
  }
  next();
}

/**
 * POST /admin/orders/:id/fulfillments (core route): holds the order's lock (the one the customer
 * cancel and the packed milestone take) until the core handler has answered, so staff cannot
 * create a fulfilment between the customer cancel's check and its cancel (security review L1).
 * Marking a parcel shipped and cancelling one take it too: which parcel collects the cash is
 * saved at that moment and depends on the order's other parcels (#495).
 */
export async function holdOrderLockForFulfilment(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const locking = req.scope.resolve(Modules.LOCKING);
  const key = orderMetadataLockKey(req.params.id!);
  const ownerId = `order-fulfilment:${randomUUID()}`;
  // acquire() throws while the key is taken: retry for up to LOCK_WAIT_MS.
  for (let waited = 0; ; waited += 100) {
    try {
      await locking.acquire(key, { ownerId, expire: LOCK_EXPIRE_SECONDS });
      break;
    } catch (err) {
      if (waited >= LOCK_WAIT_MS) return next(err);
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    void locking.release(key, { ownerId }).catch(() => undefined);
  };
  const end = res.end.bind(res) as (...args: unknown[]) => MedusaResponse;
  res.end = ((...args: unknown[]) => {
    const out = end(...args);
    release();
    return out;
  }) as typeof res.end;
  res.on("close", release);
  next();
}

/**
 * Marking a parcel shipped by hand, after `holdOrderLockForFulfilment`: refused while a courier
 * books it, and once it is booked accepted with the booking's own number only, or two parcels with
 * the same cash could be on their way (#495).
 */
export async function refuseWhileBooking(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const [f] = await req.scope
    .resolve(Modules.FULFILLMENT)
    .listFulfillments(
      { id: req.params.fulfillment_id! },
      { select: ["id", "metadata", "shipped_at"] },
    );
  // `requireTrackingNumber` ran before: every label has a number. A shipped one: core says so.
  const labels = (req.body as { labels?: { tracking_number: string }[] }).labels ?? [];
  const refused =
    f && !f.shipped_at
      ? refuseHandShipping(
          f,
          labels.map((l) => l.tracking_number.trim()),
        )
      : null;
  if (refused) {
    res.status(400).json({ type: "invalid_data", message: refused });
    return;
  }
  next();
}

/**
 * Core routes nothing of ours uses. `POST /admin/fulfillments/:id/shipment` marks a parcel shipped
 * past the order's lock and `refuseWhileBooking` (#495); the admin ships through the order's route.
 * The other two are store routes that act on an order by id alone (security review H1): order
 * transfer (`POST /store/orders/:id/transfer/*` needs only some signed-in customer and answers with
 * the whole order) and returns (`POST /store/returns`, no sign-in at all). An order id is no secret
 * (the guest lookup hands it out while the order can be cancelled), so all three answer 404 as if
 * they did not exist.
 */
export function refuseUnusedOrderRoute(_req: MedusaRequest, res: MedusaResponse) {
  res.status(404).json({ type: "not_found", message: "Not found" });
}
