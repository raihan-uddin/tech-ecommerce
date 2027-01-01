import { AsyncLocalStorage } from "node:async_hooks";
import { container as appContainer } from "@medusajs/framework";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { CSVNormalizer, MedusaError } from "@medusajs/framework/utils";
import { auditActor, currentAuditActor } from "../../lib/audit/actor";
import { recordAuditWithRetry, type AuditActor } from "../../lib/audit/record";
import { stripSuccessorKeys, SUCCESSOR_METADATA_KEYS } from "../../lib/discontinued";
import { isTooDeep, TOO_MANY_LEVELS } from "../../lib/plain-path";
import { checkProductText } from "../../lib/product-text-guard";
import { PRODUCT_IN_STOCK_MIN } from "../../lib/stock-state";

type ImportedProducts = {
  toCreate: Record<string, { handle?: string; metadata?: unknown }>;
  toUpdate: Record<string, { handle?: string; metadata?: unknown }>;
};

/** The products whose guarded keys were stripped while the current upload request is read. */
const upload = new AsyncLocalStorage<string[]>();

/** The note in the audit log that an import left guarded keys out (issue 1627). Fail-open. */
function auditStrips(container: MedusaContainer, actor: AuditActor, handles: string[]) {
  if (!handles.length) return;
  void recordAuditWithRetry(container, {
    actor,
    action: "products.import.keys_stripped",
    entity_type: "products",
    after: {
      count: handles.length,
      handles,
      stripped: [...SUCCESSOR_METADATA_KEYS, PRODUCT_IN_STOCK_MIN],
    },
  });
}

/**
 * Medusa's CSV import (`POST /admin/products/import` and `/imports`) reads a "Product Metadata"
 * column and runs the batch workflow itself, past the guard on `POST /admin/products/batch`
 * (issue 1316). Both routes turn rows into products with this one normaliser, and the confirm
 * step only writes what it returned, so its result is stripped like any other product write.
 * A middleware would have to read the file the way Medusa does, and the two routes already use
 * different CSV readers; Medusa has no hook between reading the file and the write.
 *
 * This folder is loaded in every mode (server and worker).
 */
const proccess = CSVNormalizer.prototype.proccess;

CSVNormalizer.prototype.proccess = function (this: CSVNormalizer, ...args) {
  const products = proccess.apply(this, args) as ImportedProducts;
  const handles: string[] = [];
  for (const group of [products.toCreate, products.toUpdate]) {
    for (const [key, product] of Object.entries(group)) {
      // The metadata columns hold JSON as text, so the check of the request's body has not seen it.
      if (isTooDeep(product)) {
        throw new MedusaError(MedusaError.Types.INVALID_DATA, TOO_MANY_LEVELS);
      }
      // New products are keyed by handle, existing ones by id.
      if (stripSuccessorKeys(product)) handles.push(product.handle ?? key);
      // The product text keys of issue 303 keep the content route's rules here too.
      const error = checkProductText(product);
      if (error) throw new MedusaError(MedusaError.Types.INVALID_DATA, error);
    }
  }
  // A large file is read in several parts within one upload request: the route's middleware
  // writes one entry for all of them. Outside a request (a job, the worker) each part is noted.
  const collected = upload.getStore();
  if (collected) collected.push(...handles);
  else auditStrips(appContainer, currentAuditActor(), handles);
  return products as ReturnType<typeof proccess>;
};

/** Reads an import file without noting what was stripped: Medusa reads it again right after. */
export const withoutStripNotes = <T>(read: () => Promise<T>) => upload.run([], read);

/**
 * On the two upload routes: one audit entry per file, by the person who uploaded it, when the
 * response is sent (the file is read, and stripped, during the upload; confirming it only
 * writes what was read).
 */
export function auditImportStrips(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const handles: string[] = [];
  const end = res.end.bind(res) as (...args: unknown[]) => MedusaResponse;
  res.end = ((...args: unknown[]) => {
    if (res.statusCode < 400) auditStrips(req.scope, auditActor(req), handles.splice(0));
    return end(...args);
  }) as typeof res.end;
  upload.run(handles, next);
}
