import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { requestPath } from "./rbac/guard";
import { withStockLock } from "./stock-lock";

/** Released after this long even if the handler never answers. */
const MAX_HOLD_MS = 60_000;

/** Most items (and level ids) one request may name: each is a key taken in turn. */
export const MAX_LOCKED_ITEMS = 500;
/** An inventory item id as Medusa makes it: never a key of another lock (`order-metadata:…`). */
const ITEM_ID = /^iitem_[0-9A-Za-z]{1,64}$/;

const strings = (list: unknown[]) =>
  list.filter((id): id is string => typeof id === "string" && id !== "");
const entries = (v: unknown) =>
  Array.isArray(v)
    ? (v.filter((e) => e && typeof e === "object") as Record<string, unknown>[])
    : [];

/** What a request names, before anything is looked up: item ids and level ids. */
type Named = { items: string[]; levels: string[] };

function batchNames(req: MedusaRequest): Named {
  const body = (req.body ?? {}) as { create?: unknown; update?: unknown; delete?: unknown };
  const named = [...entries(body.create), ...entries(body.update)];
  return {
    items: strings(named.map((e) => e.inventory_item_id)),
    levels: strings([
      ...named.map((e) => e.id),
      ...(Array.isArray(body.delete) ? body.delete : []),
    ]),
  };
}

function names(req: MedusaRequest): Named {
  const none: Named = { items: [], levels: [] };
  if (req.method !== "POST" && req.method !== "DELETE") return none;
  const [admin, resource, ...rest] = (requestPath(req) ?? "").split("/").slice(1);
  if (admin?.toLowerCase() !== "admin" || resource?.toLowerCase() !== "inventory-items")
    return none;
  const at = (i: number) => rest[i]?.toLowerCase();
  if (at(0) === "location-levels") {
    return rest.length === 2 && at(1) === "batch" ? batchNames(req) : none;
  }
  if (!rest[0]) return none;
  const id = decodeURIComponent(rest[0]);
  // Deleting the item deletes its levels; editing the item (POST) does not touch stock.
  if (rest.length === 1) return req.method === "DELETE" ? { items: [id], levels: [] } : none;
  if (at(1) !== "location-levels") return none;
  if (rest.length !== 3 || at(2) !== "batch") return { items: [id], levels: [] };
  const batch = batchNames(req);
  return { items: [id, ...batch.items], levels: batch.levels };
}

/**
 * The inventory items whose stock levels a core admin request creates, changes or deletes; none
 * for any other request. `POST /admin/inventory-items` (a new item with its first levels) has no
 * id yet that another write could name.
 *
 * The ids come from the path and the body before Medusa has validated them, and the lock key is
 * the bare id, so only items that exist are returned (security review of PR 1639): a made-up id,
 * or the key of another lock, is dropped and takes no lock. More than MAX_LOCKED_ITEMS names is
 * refused (400) before anything is looked up or locked.
 */
export async function stockWriteItems(req: MedusaRequest): Promise<string[]> {
  const named = names(req);
  const levelIds = [...new Set(named.levels)];
  const candidates = new Set(named.items.filter((id) => ITEM_ID.test(id)));
  if (new Set(named.items).size + levelIds.length > MAX_LOCKED_ITEMS) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `One stock change can name at most ${MAX_LOCKED_ITEMS} products. Send it in smaller parts.`,
    );
  }
  const inventory = req.scope.resolve(Modules.INVENTORY);
  if (levelIds.length) {
    const levels = await inventory.listInventoryLevels(
      { id: levelIds },
      { select: ["inventory_item_id"], take: null },
    );
    for (const l of levels) candidates.add(l.inventory_item_id);
  }
  if (!candidates.size) return [];
  const found = await inventory.listInventoryItems(
    { id: [...candidates] },
    { select: ["id"], take: null },
  );
  return found.map((i) => i.id).sort();
}

/**
 * Runs the rest of the chain and settles once it has answered and the audit has tried to write its
 * entry once (`res.locals.auditWritten`), so a lock held around it covers the handler's write.
 */
export const untilAnswered = (res: MedusaResponse, next: MedusaNextFunction) =>
  new Promise<void>((resolve) => {
    const cap = setTimeout(() => resolve(), MAX_HOLD_MS);
    cap.unref();
    const release = () => {
      clearTimeout(cap);
      resolve();
    };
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
  });

/**
 * Core stock routes (`/admin/inventory-items/...location-levels...`, issue 1622): holds the stock
 * lock of the items the request names from before the audit reads "before" until the core
 * handler has answered and the audit has read "after" and tried to write its entry once
 * (`res.locals.auditWritten`, set by auditCoreWrites), so the handler's read and write and both audit snapshots see no other stock
 * write. Goes before auditCoreWrites in the `/admin/*` chain. 409 when the lock stays taken.
 */
export async function holdStockLock(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  let items: string[];
  try {
    items = await stockWriteItems(req);
  } catch (err) {
    return next(err);
  }
  if (!items.length) return next();
  let entered = false;
  await withStockLock(req.scope, items, () => {
    entered = true;
    return untilAnswered(res, next);
  }).catch((err: unknown) => {
    if (!entered) next(err);
  });
}
