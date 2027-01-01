import { AsyncLocalStorage } from "node:async_hooks";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { IFileModuleService, MedusaContainer } from "@medusajs/framework/types";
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
import { notifyPhotosLeft, withImportPhotos } from "../../lib/product-import-photos";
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
    readsText: true,
    writeStepId: "batch-products-as-step",
  },
];

const reading = new AsyncLocalStorage<FileRows>();
/** Where the upload request finds the problems: a workflow passes on only an error's text. */
const uploads = new AsyncLocalStorage<{ refusal?: ImportRefusal }>();

const PRICE = "variant price ";
/** A price above 0, as the shop shows it. `Number()` would also take "5.000", "1e3" and "-5". */
const isPrice = (value: string) => /^\d+(\.\d{1,2})?$/.test(value) && Number(value) > 0;

/** What a spreadsheet makes of a long number, and of Bangla ("\uFFFD", "???", "à¦•") without UTF-8. */
const SHORTENED = /^\d+(\.\d+)?E\+\d+$/i;
const LOST_LETTERS = /\uFFFD|\?\?\?|\u00E0[\u00A6\u00A7]/;
const DAMAGED = [
  { key: "product handle", column: "Product Handle", what: "number", pattern: SHORTENED },
  { key: "variant sku", column: "Variant Sku", what: "number", pattern: SHORTENED },
  { key: "variant barcode", column: "Variant Barcode", what: "number", pattern: SHORTENED },
  { key: "product title", column: "Product Title", what: "text", pattern: LOST_LETTERS },
  {
    key: "product description",
    column: "Product Description",
    what: "text",
    pattern: LOST_LETTERS,
  },
  { key: "variant title", column: "Variant Title", what: "text", pattern: LOST_LETTERS },
] as const;
/** Medusa takes only these two words, and answers anything else with a technical error. */
const TRUE_FALSE = /^(true|false)$/i;
const TRUE_FALSE_COLUMNS = [
  "Variant Manage Inventory",
  "Variant Allow Backorder",
  "Product Discountable",
  "Product Is Giftcard",
];
/** A description is long: this much of it, from just before the damage. */
const DAMAGED_CHARACTERS = 40;

/** As the older route finds it; the admin's route only reads commas. */
const delimiterOf = (header: string) => [",", ";", "|"].find((d) => header.includes(d)) ?? ",";

/** The column names as they are in the file: both readers keep only the last of two equal ones. */
const headerOf = (line: string, delimiter: string) =>
  (line.match(new RegExp(`"(?:[^"]|"")*"|[^${delimiter}]+`, "g")) ?? [])
    .map((name) => name.trim().replace(/^"|"$/g, "").trim())
    .filter(Boolean);

/** The first line of a file; the rest of it is not read. */
async function firstLine(container: MedusaContainer, fileKey: string) {
  let text = "";
  for await (const part of await container.resolve(Modules.FILE).getDownloadStream(fileKey)) {
    text += part;
    if (text.includes("\n")) break;
  }
  return text.split("\n")[0]!;
}

/**
 * The reader of the older route turns "5.000" into 5 and an option value "12" into a number. A
 * no-break space keeps every cell the text that is in the file; `preProcess` trims it off.
 */
const keepText = (csv: string) => {
  const text = csv.replace(/^\uFEFF/, "");
  const delimiter = delimiterOf(text.split("\n")[0]!);
  const cells = new RegExp(`"([^"]*(?:""[^"]*)*)"|[^${delimiter}\\n]+`, "g");
  return text.replace(cells, (cell, quoted?: string) =>
    quoted === undefined ? `\u00A0${cell}` : `"\u00A0${quoted}"`,
  );
};
const { preProcess } = CSVNormalizer;
const { proccess } = CSVNormalizer.prototype;

CSVNormalizer.preProcess = function (this: unknown, raw, rowNumber) {
  const read = reading.getStore();
  if (!read) return preProcess.call(CSVNormalizer, raw, rowNumber);
  // Medusa exports each detail of a variant as "Variant Metadata.sold_by" and then refuses that name.
  // Left out, the shop keeps what it has.
  const known = Object.fromEntries(
    Object.entries(raw).filter(([name]) => !/^\s*variant metadata\./i.test(name)),
  ) as typeof raw;
  // As a spreadsheet counts them, for Medusa's own messages too: the header is row 1.
  const row = rowNumber + 1;
  const cells = preProcess.call(CSVNormalizer, known, row) as Record<string, string | undefined>;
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
      sku: cells["variant sku"],
      prices: Object.keys(cells).filter(
        (key) => key.startsWith(PRICE) && isPrice(cells[key] ?? ""),
      ),
      options: Object.keys(cells).flatMap((key) => {
        const n = /^variant option (\d+) name$/.exec(key)?.[1];
        return n && cells[key] ? [Number(n)] : [];
      }),
    });
  }
  // Such a file is refused for its rows only.
  if (read.count > MAX_IMPORT_ROWS) return cells;
  const example = Object.keys(cells).filter(
    (key) => key.startsWith(PRICE) && /example/i.test(String(cells[key])),
  );
  if (example.length) {
    read.examples.push(row);
    for (const key of example) cells[key] = "";
  }
  const name = {
    product: cells["product title"] ?? cells["product handle"] ?? cells["product id"] ?? "",
    ...(cells["variant sku"] ? { sku: cells["variant sku"] } : { variant: cells["variant title"] }),
  };
  for (const { key, column, what, pattern } of DAMAGED) {
    const cell = cells[key] ?? "";
    const at = cell.search(pattern);
    if (at < 0) continue;
    const from = Math.max(0, at - DAMAGED_CHARACTERS / 2);
    const value = cell.slice(from, from + DAMAGED_CHARACTERS);
    // The rows of a product repeat its texts: named once.
    const known =
      what === "text" &&
      read.damaged.some((d) => {
        const other = read.rows[d.row - 2];
        return (
          d.column === column &&
          d.value === value &&
          other?.id === cells["product id"] &&
          other?.handle === cells["product handle"]
        );
      });
    if (!known) read.damaged.push({ row, ...name, column, what, value });
    // Two shortened barcodes look the same: that would be a second problem for the same cell.
    if (key === "variant sku" || key === "variant barcode") cells[key] = "";
  }
  for (const column of TRUE_FALSE_COLUMNS) {
    const key = column.toLowerCase();
    const value = cells[key];
    if (!value || TRUE_FALSE.test(value)) continue;
    read.notTrueFalse.push({ row, ...name, column, value });
    cells[key] = "";
  }
  for (const key of Object.keys(cells)) {
    const value = cells[key];
    if (!key.startsWith(PRICE) || !value) continue;
    if (!read.priceColumns.includes(key)) read.priceColumns.push(key);
    if (isPrice(value)) continue;
    read.noNumbers.push({
      row,
      ...name,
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
    photos: Object.assign({}, ...parts.map((p: FileProducts) => p.photos)),
  };
}

/** The file with the products that Medusa's writing step reads. */
const storeProducts = async (files: IFileModuleService, products: FileProducts) =>
  (
    await files.createFiles({
      filename: "product-import.json",
      content: JSON.stringify(products),
      mimeType: "application/json",
    })
  ).id;

const LOCK = "product-csv-import";
/** Longer than any import; it only counts when the server stops in the middle of one. */
const LOCK_SECONDS = 30 * 60;

type Args = Parameters<ReturnType<typeof requireStepHandler>["invoke"]>[0];
const WRAPPED = Symbol.for("technova.productImportCheck.wrapped");

for (const { workflowId, readStepId, writeStepId, readsText } of IMPORTS) {
  const read = requireStepHandler(workflowId, readStepId);
  if ((read as Record<symbol, boolean>)[WRAPPED]) continue;
  (read as Record<symbol, boolean>)[WRAPPED] = true;
  const readFile = read.invoke;
  read.invoke = async (args: Args) => {
    const rows: FileRows = {
      count: 0,
      header: [],
      columns: [],
      priceColumns: [],
      examples: [],
      noNumbers: [],
      damaged: [],
      notTrueFalse: [],
      rows: [],
    };
    const input = args.payload as { fileContent: string; fileKey: string };
    const file = readsText
      ? { ...args, payload: { ...input, fileContent: keepText(input.fileContent) } }
      : args;
    const res = await reading.run(rows, () => readFile(file));
    const header = readsText
      ? input.fileContent.split("\n")[0]!
      : await firstLine(args.container, input.fileKey);
    rows.header = headerOf(header, readsText ? delimiterOf(header) : ",");
    const output = (res as { output: { output: Chunks | FileProducts } }).output.output;
    const files = args.container.resolve(Modules.FILE);
    const parts = "chunks" in output ? output.chunks.map((c) => c.id) : [];
    let refusal: ImportRefusal | null;
    try {
      const products = await productsOf(args.container, output);
      await fillImportIds(args.container, products);
      refusal = await checkProductImport(args.container, products, rows);
      if (!refusal && "chunks" in output) {
        output.chunks = [{ ...output.chunks[0], id: await storeProducts(files, products) }];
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
      // The step takes its input from what the reading step returned.
      const was = args.invoke?.[readStepId] as { output: { output: Chunks | FileProducts } };
      const file = was.output.output;
      const products = await productsOf(args.container, file);
      let res: unknown;
      const left = await withImportPhotos(args.container, products, async () => {
        let output: Chunks | FileProducts = products;
        if ("chunks" in file) {
          const files = args.container.resolve(Modules.FILE);
          output = { chunks: [{ id: await storeProducts(files, products) }] };
          await files.deleteFiles(file.chunks.map((c) => c.id));
        }
        const now = { ...was, output: { ...was.output, output } };
        res = await writeProducts({ ...args, invoke: { ...args.invoke, [readStepId]: now } });
      });
      await notifyPhotosLeft(args.container, left);
      return res;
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
