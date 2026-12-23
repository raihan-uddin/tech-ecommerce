import { randomUUID } from "node:crypto";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";

/**
 * One lock per order for every writer of `order.metadata` (issue 1539): staff notes, COD calls,
 * delivery milestones and the core order route (pickup ready, the admin's metadata editor; that
 * route never writes the server-owned keys, which guardServerOrderMetadata in api/middlewares.ts
 * drops from its body, issue 1563).
 * Medusa merges metadata in the app (read, merge, write the whole object), so two writers that
 * overlap can each write back the other's stale keys; under one shared lock they run one at a
 * time, and each re-reads the metadata inside it and writes only its own key.
 */
export const orderMetadataLockKey = (orderId: string) => `order-metadata:${orderId}`;

const LOCK_WAIT_SECONDS = 10;
const LOCK_EXPIRE_SECONDS = 30;

/** Runs `fn` (a whole workflow run, so its compensation too) under the order's metadata lock. */
export function withOrderMetadataLock<T>(
  container: MedusaContainer,
  orderId: string,
  fn: () => Promise<T>,
): Promise<T> {
  return container
    .resolve(Modules.LOCKING)
    .execute(orderMetadataLockKey(orderId), fn, { timeout: LOCK_WAIT_SECONDS });
}

/**
 * Re-reads the order's metadata and writes one key only: `next` gets the key's current value.
 * Call it under `withOrderMetadataLock`. Throws NOT_FOUND for an unknown order.
 */
export async function writeOrderMetadataKey<T>(
  container: MedusaContainer,
  orderId: string,
  key: string,
  next: (current: unknown) => T,
): Promise<{ before: unknown; after: T }> {
  const orders = container.resolve(Modules.ORDER);
  const order = await orders.retrieveOrder(orderId, { select: ["id", "metadata"] });
  const before = (order.metadata as Record<string, unknown> | null)?.[key];
  const after = next(before);
  await orders.updateOrders(orderId, { metadata: { [key]: after } });
  return { before, after };
}

/**
 * Compensation: puts one key back as it was. A key that did not exist is removed: Medusa's
 * metadata merge deletes a key sent as "" (sending the old object would keep the new key).
 */
export async function restoreOrderMetadataKey(
  container: MedusaContainer,
  orderId: string,
  key: string,
  before: unknown,
): Promise<void> {
  await container
    .resolve(Modules.ORDER)
    .updateOrders(orderId, { metadata: { [key]: before === undefined ? "" : before } });
}

/**
 * POST /admin/orders/:id (core route) with a `metadata` key: holds the order's metadata lock until the
 * core handler has responded, so its read-merge-write cannot overlap a note, COD call or
 * tracking save on the same order.
 */
export async function holdOrderMetadataLock(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== "object" || !Object.hasOwn(body, "metadata")) return next();
  const locking = req.scope.resolve(Modules.LOCKING);
  const key = orderMetadataLockKey(req.params.id!);
  const ownerId = `order-route:${randomUUID()}`;
  // acquire() throws while the key is taken: retry for up to LOCK_WAIT_SECONDS.
  for (let waited = 0; ; waited += 100) {
    try {
      await locking.acquire(key, { ownerId, expire: LOCK_EXPIRE_SECONDS });
      break;
    } catch (err) {
      if (waited >= LOCK_WAIT_SECONDS * 1000) throw err;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  // Released only once the handler has responded (`end`); a client that disconnects early does
  // not free the lock while the handler may still be writing: the expiry covers that case.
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
  next();
}
