import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { requestPath } from "./rbac/guard";
import { withStockLock } from "./stock-lock";

/** Released after this long even if the handler never answers. */
const MAX_HOLD_MS = 60_000;

const strings = (list: unknown[]) =>
  list.filter((id): id is string => typeof id === "string" && id !== "");
const entries = (v: unknown) =>
  Array.isArray(v)
    ? (v.filter((e) => e && typeof e === "object") as Record<string, unknown>[])
    : [];

/** Items named in a level batch body: by item id, or by the id of one of their levels. */
async function batchItems(req: MedusaRequest): Promise<string[]> {
  const body = (req.body ?? {}) as { create?: unknown; update?: unknown; delete?: unknown };
  const named = [...entries(body.create), ...entries(body.update)];
  const levelIds = strings([
    ...named.map((e) => e.id),
    ...(Array.isArray(body.delete) ? body.delete : []),
  ]);
  const levels = levelIds.length
    ? await req.scope
        .resolve(Modules.INVENTORY)
        .listInventoryLevels({ id: levelIds }, { select: ["inventory_item_id"], take: null })
    : [];
  return [
    ...strings(named.map((e) => e.inventory_item_id)),
    ...levels.map((l) => l.inventory_item_id),
  ];
}

/**
 * The inventory items whose stock levels a core admin request creates, changes or deletes; none
 * for any other request. `POST /admin/inventory-items` (a new item with its first levels) has no
 * id yet that another write could name.
 */
export async function stockWriteItems(req: MedusaRequest): Promise<string[]> {
  if (req.method !== "POST" && req.method !== "DELETE") return [];
  const [admin, resource, ...rest] = (requestPath(req) ?? "").split("/").slice(1);
  if (admin?.toLowerCase() !== "admin" || resource?.toLowerCase() !== "inventory-items") return [];
  const at = (i: number) => rest[i]?.toLowerCase();
  if (at(0) === "location-levels") {
    return rest.length === 2 && at(1) === "batch" ? batchItems(req) : [];
  }
  if (!rest[0]) return [];
  const id = decodeURIComponent(rest[0]);
  // Deleting the item deletes its levels; editing the item (POST) does not touch stock.
  if (rest.length === 1) return req.method === "DELETE" ? [id] : [];
  if (at(1) !== "location-levels") return [];
  return rest.length === 3 && at(2) === "batch" ? [id, ...(await batchItems(req))] : [id];
}

/**
 * Core stock routes (`/admin/inventory-items/...location-levels...`, issue 1622): holds the stock
 * lock of the items the request names from before the audit reads "before" until the core
 * handler has answered and the audit has read "after" (`res.locals.auditWritten`, set by
 * auditCoreWrites), so the handler's read and write and both audit snapshots see no other stock
 * write. Goes before auditCoreWrites in the `/admin/*` chain. 409 when the lock stays taken.
 */
export async function holdStockLock(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const items = await stockWriteItems(req);
  if (!items.length) return next();
  let entered = false;
  await withStockLock(
    req.scope,
    items,
    () =>
      new Promise<void>((resolve) => {
        const release = () => resolve();
        entered = true;
        setTimeout(release, MAX_HOLD_MS).unref();
        const end = res.end.bind(res) as (...args: unknown[]) => MedusaResponse;
        res.end = ((...args: unknown[]) => {
          const out = end(...args);
          void Promise.resolve((res.locals as { auditWritten?: unknown }).auditWritten).then(
            release,
            release,
          );
          return out;
        }) as typeof res.end;
        next();
      }),
  ).catch((err: unknown) => {
    if (!entered) next(err);
  });
}
