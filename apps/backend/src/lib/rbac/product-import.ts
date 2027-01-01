import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { createWorkflow, WorkflowResponse } from "@medusajs/framework/workflows-sdk";
import {
  importProductsAsChunksWorkflowId,
  importProductsWorkflowId,
  normalizeCsvStep,
  normalizeCsvStepId,
  normalizeCsvToChunksStepId,
} from "@medusajs/medusa/core-flows";
import { withoutStripNotes } from "../../workflows/hooks/product-import-metadata";
import { can, deny, staffAccess } from "./guard";
import {
  extraRights,
  missingRights,
  PRICES,
  productBatch,
  STOCK,
  type ProductBatch,
} from "./product-write";

/** Reads an import file the way Medusa does, without starting the import. */
const readProductImport = createWorkflow("read-product-import", (content: string) => {
  return new WorkflowResponse(normalizeCsvStep(content));
});

/** The products an upload brings in: the file itself, or the key of one that is stored. */
async function uploaded(req: MedusaRequest): Promise<ProductBatch> {
  const file = (req as { file?: { buffer: Buffer } }).file;
  const key = (req.body as { file_key?: unknown } | undefined)?.file_key;
  // Medusa refuses a request with neither.
  if (!file && typeof key !== "string") return {};
  const content =
    file?.buffer ?? (await req.scope.resolve(Modules.FILE).getAsBuffer(key as string));
  const { result, errors } = await withoutStripNotes(() =>
    readProductImport(req.scope).run({ input: content.toString("utf-8"), throwOnError: false }),
  );
  if (!errors.length) return result as ProductBatch;
  // The upload itself refuses a file that cannot be read, with the list of its problems. That list
  // names stored prices.
  if (can(staffAccess(req), "prices.view")) return {};
  throw errors[0]!.error;
}

/** The products a waiting import will write: what Medusa read at the upload and kept. */
export async function waitingImport(req: MedusaRequest): Promise<ProductBatch[] | null> {
  const path = (req.originalUrl ?? req.url).toLowerCase();
  const chunked = path.startsWith("/admin/products/imports/");
  const [run] = await req.scope.resolve(Modules.WORKFLOW_ENGINE).listWorkflowExecutions(
    {
      workflow_id: chunked ? importProductsAsChunksWorkflowId : importProductsWorkflowId,
      transaction_id: req.params.transaction_id,
    },
    { select: ["id", "context"], order: { id: "DESC" }, take: 1 },
  );
  const steps = (
    run?.context as
      { data?: { invoke?: Record<string, { output?: { output?: unknown } }> } } | undefined
  )?.data?.invoke;
  if (!chunked) {
    const read = steps?.[normalizeCsvStepId]?.output?.output as ProductBatch | undefined;
    return read?.create && read.update ? [read] : null;
  }
  const parts = (
    steps?.[normalizeCsvToChunksStepId]?.output?.output as { chunks?: { id: string }[] } | undefined
  )?.chunks;
  if (!parts) return null;
  const files = req.scope.resolve(Modules.FILE);
  return Promise.all(
    parts.map(async (p) => JSON.parse((await files.getAsBuffer(p.id)).toString("utf-8"))),
  );
}

/**
 * Both steps of both product imports. The upload is checked so the person hears it before
 * confirming; the confirm is the check that counts, because it writes, on what the import itself
 * read: someone else may confirm, the products may have changed since, and this reader drops a
 * metadata cell that the import takes. An import that cannot be read there needs both rights.
 */
export async function productImportRights(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const access = staffAccess(req);
  if (can(access, PRICES) && can(access, STOCK)) return next();
  const batches = req.params.transaction_id ? await waitingImport(req) : [await uploaded(req)];
  const needed = new Set(batches ? [] : [PRICES, STOCK]);
  for (const batch of batches ?? []) {
    for (const right of await extraRights(req.scope, productBatch(batch))) needed.add(right);
  }
  const missing = [...needed].filter((right) => !can(access, right));
  if (missing.length) return deny(req, res, missingRights(missing), missing);
  return next();
}
