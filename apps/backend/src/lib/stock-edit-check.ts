import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { requestPath } from "./rbac/guard";

/** Most units of one product at one location: the limit of the quantity boxes in the admin. */
export const MAX_STOCK_QUANTITY = 1_000_000;

// The messages are shown to staff (বাংলা in src/admin/lib/sdk.ts).
export const STOCK_QUANTITY_MESSAGE = "The quantity must be a whole number from 0 to 1,000,000.";
/** The page reads the new figure from this text (`stockNow` in src/admin/lib/sdk.ts). */
export const stockChangedMessage = (now: number) =>
  `This stock changed while you were editing: it is now ${now}. Check the number and save again.`;

/** Answered as 409 with its own message, like StockBusyError (lib/stock-lock.ts). */
export class StockChangedError extends Error {
  readonly status = 409;
  readonly statusCode = 409;
  readonly expose = true;
  constructor(now: number) {
    super(stockChangedMessage(now));
  }
}

type Body = Record<string, unknown>;
const isObject = (v: unknown): v is Body => !!v && typeof v === "object" && !Array.isArray(v);
const LEVEL = /^\/admin\/inventory-items\/([^/]+)\/location-levels\/([^/]+)$/i;

/**
 * Checks a stock write through Medusa's inventory routes (issue 1813). Goes after `holdStockLock`,
 * so the stock is compared under the lock it is then written in, and before `auditCoreWrites`.
 *
 * - Every `stocked_quantity` in the body, alone or in a list, is a whole number from 0 to
 *   MAX_STOCK_QUANTITY (400); Medusa itself takes any number from 0.
 * - `POST /admin/inventory-items/:id/location-levels/:location_id` also takes
 *   `expected_quantity`: the figure the staff member saw. When the stock is no longer that,
 *   nothing is written and the answer is 409 with the figure there is now. Callers that do not
 *   send it (Medusa's own inventory page) write as before. It is taken out of the body, because
 *   Medusa refuses fields it does not know.
 */
export async function checkStockEdit(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const path = requestPath(req) ?? "";
  const body = req.body;
  if (req.method !== "POST" || !/^\/admin\/inventory-items(\/|$)/i.test(path) || !isObject(body)) {
    return next();
  }
  try {
    const lists = [body.create, body.update, body.location_levels].filter(Array.isArray).flat();
    for (const { stocked_quantity: q } of [body, ...lists.filter(isObject)]) {
      if (q === undefined) continue;
      if (!Number.isInteger(q) || (q as number) < 0 || (q as number) > MAX_STOCK_QUANTITY) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, STOCK_QUANTITY_MESSAGE);
      }
    }
    const [, item, location] = LEVEL.exec(path) ?? [];
    if (item && location && location.toLowerCase() !== "batch" && "expected_quantity" in body) {
      const { expected_quantity: expected } = body;
      if (typeof expected !== "number") {
        throw new MedusaError(
          MedusaError.Types.INVALID_DATA,
          "expected_quantity must be a number: the stock that was shown.",
        );
      }
      delete body.expected_quantity;
      const [level] = await req.scope.resolve(Modules.INVENTORY).listInventoryLevels({
        inventory_item_id: decodeURIComponent(item),
        location_id: decodeURIComponent(location),
      });
      // No level: Medusa answers 404.
      const now = level && Number(level.stocked_quantity);
      if (now !== undefined && now !== expected) throw new StockChangedError(now);
    }
  } catch (err) {
    return next(err);
  }
  next();
}
