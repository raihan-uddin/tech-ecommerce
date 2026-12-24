import { AsyncLocalStorage } from "node:async_hooks";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import { CSVNormalizer, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  importProductsAsChunksWorkflowId,
  importProductsWorkflowId,
  normalizeCsvStepId,
  normalizeCsvToChunksStepId,
  processImportChunksStepId,
  waitConfirmationProductImportStepId,
} from "@medusajs/medusa/core-flows";
import {
  checkProductImport,
  fillImportIds,
  type FileProducts,
  type FileRows,
} from "../../lib/product-import-check";
import {
  IMPORT_REFUSED,
  IMPORT_RUNNING,
  IMPORT_RUNNING_TEXT,
  importRefusalMessage,
  MAX_IMPORT_ROWS,
  type ImportRefusal,
} from "../../lib/product-import-problems";
import { requireStepHandler } from "./slug-redirects";

// Medusa's product CSV import, checked before anything is written (issues 1964, 1985, 1986): when
// the file is uploaded and again when staff press "Import", because the shop may have changed in
// between. One import at a time. Medusa has no hook in this workflow, so the steps are wrapped as
// in `slug-redirects.ts`; boot throws when a Medusa upgrade moves them.

/** The two routes: the admin's, which works with files, and the older one that takes the CSV. */
const IMPORTS = [
  {
    workflowId: importProductsAsChunksWorkflowId,
    readStepId: normalizeCsvToChunksStepId,
    writeStepId: processImportChunksStepId,
  },
  {
    workflowId: importProductsWorkflowId,
    readStepId: normalizeCsvStepId,
    writeStepId: "batch-products-as-step",
  },
];

const reading = new AsyncLocalStorage<FileRows>();
/** Where the upload request finds the problems: a workflow passes on only an error's text. */
const uploads = new AsyncLocalStorage<{ refusal?: ImportRefusal }>();

const PRICE = "variant price ";
const { preProcess } = CSVNormalizer;
const { proccess } = CSVNormalizer.prototype;

CSVNormalizer.preProcess = function (this: unknown, raw, rowNumber) {
  const read = reading.getStore();
  if (!read) return preProcess.call(CSVNormalizer, raw, rowNumber);
  // As a spreadsheet counts them, for Medusa's own messages too: the header is row 1.
  const row = rowNumber + 1;
  const cells = preProcess.call(CSVNormalizer, raw, row) as Record<string, string | undefined>;
  read.count++;
  // Medusa stops at the id of a variant without its product, before the problems can be listed.
  if (!cells["product id"]) cells["variant id"] = "";
  if (read.count === 1) read.columns = Object.keys(cells);
  if (read.count <= MAX_IMPORT_ROWS) {
    read.rows.push({
      row,
      id: cells["product id"],
      handle: cells["product handle"],
      title: cells["product title"],
      variantId: cells["variant id"],
      options: Object.keys(cells).flatMap((key) => {
        const n = /^variant option (\d+) name$/.exec(key)?.[1];
        return n && cells[key] ? [Number(n)] : [];
      }),
    });
  }
  const example = Object.keys(cells).filter(
    (key) => key.startsWith(PRICE) && /example/i.test(String(cells[key])),
  );
  if (example.length) {
    read.examples.push(row);
    for (const key of example) cells[key] = "";
  }
  for (const key of Object.keys(cells)) {
    const value = cells[key];
    if (!key.startsWith(PRICE) || !value || !Number.isNaN(Number(value))) continue;
    read.noNumbers.push({
      row,
      product: cells["product title"] ?? cells["product handle"] ?? cells["product id"] ?? "",
      ...(cells["variant sku"]
        ? { sku: cells["variant sku"] }
        : { variant: cells["variant title"] }),
      column: `Variant Price ${key.slice(PRICE.length).toUpperCase()}`,
      value,
    });
    cells[key] = "";
  }
  return cells;
} as typeof CSVNormalizer.preProcess;

CSVNormalizer.prototype.proccess = function (this: CSVNormalizer, ...args) {
  const read = reading.getStore();
  if (!read) return proccess.apply(this, args);
  // Refused as a whole: reading on only counts the rows.
  if (read.count > MAX_IMPORT_ROWS) {
    return { toCreate: {}, toUpdate: {} } as ReturnType<typeof proccess>;
  }
  // Up to that size there is one part, which starts under the header.
  return proccess.call(this, 1);
};

type Chunks = { chunks: { id: string }[] };

/** The products a reading step returned: in its output, or in the files the output names. */
async function productsOf(
  container: MedusaContainer,
  output: Chunks | FileProducts,
): Promise<FileProducts> {
  if (!("chunks" in output)) return output;
  const files = container.resolve(Modules.FILE);
  const parts = await Promise.all(
    output.chunks.map(async ({ id }) =>
      JSON.parse((await files.getAsBuffer(id)).toString("utf-8")),
    ),
  );
  return {
    create: parts.flatMap((p: FileProducts) => p.create),
    update: parts.flatMap((p: FileProducts) => p.update),
  };
}

const LOCK = "product-csv-import";
/** Longer than any import; it only counts when the server stops in the middle of one. */
const LOCK_SECONDS = 30 * 60;

type Args = Parameters<ReturnType<typeof requireStepHandler>["invoke"]>[0];
const WRAPPED = Symbol.for("technova.productImportCheck.wrapped");

for (const { workflowId, readStepId, writeStepId } of IMPORTS) {
  const read = requireStepHandler(workflowId, readStepId);
  if ((read as Record<symbol, boolean>)[WRAPPED]) continue;
  (read as Record<symbol, boolean>)[WRAPPED] = true;
  const readFile = read.invoke;
  read.invoke = async (args: Args) => {
    const rows: FileRows = { count: 0, columns: [], examples: [], noNumbers: [], rows: [] };
    const res = await reading.run(rows, () => readFile(args));
    const output = (res as { output: { output: Chunks | FileProducts } }).output.output;
    const files = args.container.resolve(Modules.FILE);
    const parts = "chunks" in output ? output.chunks.map((c) => c.id) : [];
    let refusal: ImportRefusal | null;
    try {
      const products = await productsOf(args.container, output);
      await fillImportIds(args.container, products);
      refusal = await checkProductImport(args.container, products, rows);
      if (!refusal && "chunks" in output) {
        const file = await files.createFiles({
          filename: "product-import.json",
          content: JSON.stringify(products),
          mimeType: "application/json",
        });
        output.chunks = [{ ...output.chunks[0], id: file.id }];
      }
    } finally {
      // Medusa's own part: replaced by the one above, or refused.
      if (parts.length) await files.deleteFiles(parts);
    }
    if (!refusal) return res;
    const upload = uploads.getStore();
    if (upload) upload.refusal = refusal;
    throw new MedusaError(MedusaError.Types.INVALID_DATA, importRefusalMessage(refusal));
  };

  const write = requireStepHandler(workflowId, writeStepId);
  const writeProducts = write.invoke;
  write.invoke = async (args: Args) => {
    try {
      return await writeProducts(args);
    } finally {
      await args.container
        .resolve(Modules.LOCKING)
        .release(LOCK, { ownerId: args.context?.transactionId });
    }
  };
}

const refusalBody = (refusal: ImportRefusal) => ({
  type: MedusaError.Types.INVALID_DATA,
  code: IMPORT_REFUSED,
  message: importRefusalMessage(refusal),
  ...refusal,
});

/** On the two upload routes: a refused file is answered with the list of its problems. */
export function answerImportProblems(
  _req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const upload: { refusal?: ImportRefusal } = {};
  const json = res.json.bind(res);
  res.json = ((body: unknown) =>
    res.statusCode >= 400 && upload.refusal
      ? json.call(res.status(400), refusalBody(upload.refusal))
      : json(body)) as typeof res.json;
  uploads.run(upload, next);
}

type Output = Chunks | FileProducts;

/** Where an import stands; `output` is what its reading step returned. */
async function importState(
  container: MedusaContainer,
  transactionId: string,
): Promise<{ state: "waiting"; output: Output } | { state: "running" | "over" }> {
  const engine = container.resolve(Modules.WORKFLOW_ENGINE);
  for (const { workflowId, readStepId } of IMPORTS) {
    const [run] = (await engine.listWorkflowExecutions({
      workflow_id: workflowId,
      transaction_id: transactionId,
    })) as unknown as {
      state: string;
      execution?: { steps?: Record<string, { invoke?: { state?: string } }> };
      context?: { data?: { invoke?: Record<string, { output?: { output?: unknown } }> } };
    }[];
    if (!run) continue;
    if (["done", "failed", "reverted"].includes(run.state)) return { state: "over" };
    const steps = Object.entries(run.execution?.steps ?? {});
    const wait = steps.find(([id]) => id.endsWith(`.${waitConfirmationProductImportStepId}`));
    if (wait?.[1].invoke?.state !== "invoking") return { state: "running" };
    const output = run.context?.data?.invoke?.[readStepId]?.output?.output as Output;
    return { state: "waiting", output };
  }
  return { state: "over" };
}

/**
 * On the two "Import" routes: one import at a time, and the file is checked again, inside the
 * lock. A refused import still waits, so staff can put the shop right and press "Import" again, or
 * upload a corrected file; Medusa ends one that nobody starts after an hour.
 */
export async function recheckImport(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const transactionId = req.params.transaction_id!;
  const now = await importState(req.scope, transactionId);
  // Unknown, finished or already started: Medusa's own answer.
  if (now.state !== "waiting") return next();

  const locking = req.scope.resolve(Modules.LOCKING);
  try {
    await locking.acquire(LOCK, { ownerId: transactionId, expire: LOCK_SECONDS });
  } catch (err) {
    if (!/acquire lock/i.test((err as Error).message)) throw err;
    res.status(409).json({
      type: MedusaError.Types.CONFLICT,
      code: IMPORT_RUNNING,
      message: IMPORT_RUNNING_TEXT.en,
    });
    return;
  }
  // Whatever the answer is, also after an error or when nobody waits for it any more: only an
  // import that started keeps the lock, and its writing step gives it back.
  const end = res.end.bind(res) as (...args: unknown[]) => MedusaResponse;
  res.end = ((...args: unknown[]) => {
    if (res.statusCode < 400) return end(...args);
    void importState(req.scope, transactionId)
      .then(({ state }) => state !== "running" && locking.release(LOCK, { ownerId: transactionId }))
      .catch(() => {})
      .finally(() => end(...args));
    return res;
  }) as typeof res.end;

  const refusal = await checkProductImport(req.scope, await productsOf(req.scope, now.output));
  if (refusal) {
    res.status(400).json(refusalBody(refusal));
    return;
  }
  next();
}
