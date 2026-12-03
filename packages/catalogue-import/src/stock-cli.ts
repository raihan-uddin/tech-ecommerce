// Go-live stock count (#79 sheet, #629/#80 import).
//   pnpm --filter @technova/catalogue-import run stock sheet --client <id>
//   pnpm --filter @technova/catalogue-import run stock count --client <id> --file <filled .xlsx|.csv> [--dry-run]
// sheet: printable XLSX + CSV of every published product (blind count, no prices, no ERP stock),
// grouped in category order. count: validates the filled sheet and writes the stock levels to load
// (counted quantity, or 0 when not counted) plus a reconciliation report. Output stays in outDir
// (git-ignored).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { loadClient } from "@technova/clients";
import ExcelJS from "exceljs";
import { parseCsv } from "./csv.ts";
import type { MergedProduct } from "./merge.ts";
import {
  bigDifferences,
  countSheetRows,
  SHEET_COLUMNS,
  validateCount,
  type SheetRow,
} from "./stock.ts";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const abs = (p: string) => (isAbsolute(p) ? p : join(repoRoot, p));

const HEADERS: Record<keyof SheetRow, string> = {
  sku: "SKU",
  location: "Location",
  quantity: "Counted qty",
  category: "Category",
  brand: "Brand",
  model: "Model",
  name: "Name",
};

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function write(path: string, content: string | Buffer, dryRun: boolean) {
  if (dryRun) {
    console.log(`[dry-run] would write ${relative(repoRoot, path)}`);
    return;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  console.log(`wrote ${relative(repoRoot, path)}`);
}

async function sheetXlsx(rows: SheetRow[], title: string): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.created = wb.modified = new Date(0); // same sheet bytes for the same data
  const ws = wb.addWorksheet("Count", {
    pageSetup: {
      paperSize: 9, // A4
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: "3:3",
    },
    views: [{ state: "frozen", ySplit: 3 }],
  });
  ws.columns = [
    { key: "sku", width: 22 },
    { key: "location", width: 11 },
    { key: "quantity", width: 12 },
    { key: "category", width: 26 },
    { key: "brand", width: 16 },
    { key: "model", width: 26 },
    { key: "name", width: 60 },
    { key: "notes", width: 22 },
  ];
  ws.getCell("A1").value = title;
  ws.getCell("A1").font = { bold: true, size: 13 };
  ws.getCell("A2").value =
    "One row per product: write the TOTAL of showroom + shelves + store room in 'Counted qty' (0 if none). Do not guess.";
  const header = ws.getRow(3);
  header.values = [...SHEET_COLUMNS.map((c) => HEADERS[c]), "Checked by / notes"];
  header.font = { bold: true };
  header.eachCell((c) => {
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
    c.border = { bottom: { style: "thin" } };
  });
  let current = "";
  for (const r of rows) {
    if (r.category !== current) {
      current = r.category;
      const g = ws.addRow({ category: current });
      g.font = { bold: true };
      g.getCell("category").fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: { argb: "FFF3F4F6" },
      };
    }
    const row = ws.addRow(r);
    const qty = row.getCell("quantity");
    qty.border = {
      top: { style: "thin" },
      left: { style: "thin" },
      bottom: { style: "thin" },
      right: { style: "thin" },
    };
    row.getCell("name").alignment = { wrapText: true };
  }
  const guide = wb.addWorksheet("Guide");
  [
    "How to count (go-live stock count)",
    "1. Count one category at a time, shelf by shelf; the sheet is in the same order.",
    "2. One row per product: write the TOTAL of showroom display + shelves + store room.",
    "3. Write the whole number in 'Counted qty'. Write 0 when there is none. Never leave a guess.",
    "4. Products you find that are not on the sheet: add a row at the bottom with the code and name.",
    "5. Do not change the SKU column. Sign 'Checked by' for each category.",
    "6. Return the filled file (or a clear photo of each page) to the data owner.",
  ].forEach((line, i) => {
    guide.getCell(`A${i + 1}`).value = line;
    if (i === 0) guide.getCell("A1").font = { bold: true };
  });
  guide.getColumn(1).width = 100;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Filled sheet rows (CSV or XLSX), keyed by header name; rows without a SKU are skipped. */
async function readFilled(file: string) {
  const norm = (h: string) => h.trim().toLowerCase();
  const pick = (r: Record<string, string>, ...names: string[]) => {
    for (const [k, v] of Object.entries(r)) if (names.includes(norm(k))) return v ?? "";
    return "";
  };
  let records: { line: number; data: Record<string, string> }[];
  if (extname(file).toLowerCase() === ".csv") {
    records = parseCsv(readFileSync(file, "utf8")).map((data, i) => ({ line: i + 2, data }));
  } else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(file);
    const ws = wb.worksheets[0]!;
    let headers: string[] = [];
    records = [];
    ws.eachRow((row, n) => {
      // A formula cell's value is its result; otherwise the displayed text (never "[object Object]").
      const cells: string[] = [];
      for (let c = 1; c <= row.cellCount; c++) {
        const cell = row.getCell(c);
        const v = (cell.result as unknown) ?? cell.text;
        cells.push(v == null ? "" : String(v));
      }
      if (!headers.length) {
        if (cells.some((c) => norm(c) === "sku")) headers = cells;
        return;
      }
      records.push({
        line: n,
        data: Object.fromEntries(headers.map((h, i) => [h, cells[i] ?? ""])),
      });
    });
  }
  return records.map(({ line, data }) => ({
    line,
    sku: pick(data, "sku"),
    location: pick(data, "location"),
    quantity: pick(data, "quantity", "counted qty"),
  }));
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      client: { type: "string", default: process.env.CLIENT },
      file: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const [command] = positionals;
  const client = values.client;
  if (!client) throw new Error("Pass --client <id>");
  const dryRun = values["dry-run"];
  const cfg = JSON.parse(readFileSync(abs(`clients/${client}/import/import.json`), "utf8")) as {
    outDir: string;
    stockLocation: string;
  };
  const outDir = abs(cfg.outDir);
  const { products } = JSON.parse(readFileSync(join(outDir, "catalogue_merged.json"), "utf8")) as {
    products: MergedProduct[];
  };

  if (command === "sheet") {
    const order = parseCsv(
      readFileSync(abs(`clients/${client}/import/categories.csv`), "utf8"),
    ).map((r) => r.handle!.trim());
    const rows = countSheetRows(products, order, cfg.stockLocation);
    const csv =
      [
        SHEET_COLUMNS.join(","),
        ...rows.map((r) => SHEET_COLUMNS.map((c) => csvCell(r[c])).join(",")),
      ].join("\n") + "\n";
    write(join(outDir, "count-sheet.csv"), csv, dryRun);
    const title = `${loadClient(client).displayName}: stock count, location ${cfg.stockLocation}`;
    write(join(outDir, "count-sheet.xlsx"), await sheetXlsx(rows, title), dryRun);
    console.log(`${rows.length} products on the count sheet`);
    return;
  }

  if (command !== "count") throw new Error("Command: sheet | count");
  if (!values.file) throw new Error("count needs --file <filled sheet .xlsx or .csv>");
  // A relative --file is taken from the current folder, else from the repo root.
  const file = existsSync(resolve(values.file)) ? resolve(values.file) : abs(values.file);
  const result = validateCount(await readFilled(file), products, cfg.stockLocation);
  const diffs = bigDifferences(result, products);
  const counted = result.levels.filter((l) => l.status === "counted").length;
  const report = [
    "# Stock count reconciliation",
    "",
    `Location: ${cfg.stockLocation}. Published products: ${result.levels.length}. Counted: ${counted}. Not counted (set to 0): ${result.notCounted.length}. Recount before loading: ${result.recount.length}. Row problems: ${result.issues.length}.`,
    "",
    "## Recount before loading (status `problem`: not loaded)",
    result.recount.join(", ") || "none",
    "",
    "## Row problems (not applied)",
    "| Line | SKU | Problem | Value |",
    "|---|---|---|---|",
    ...result.issues.map((i) => `| ${i.line} | ${i.sku} | ${i.problem} | ${i.value} |`),
    "",
    "## Discontinued by the maker with 0 stock (unpublished at load, `unpublish: true`)",
    result.unpublishDiscontinued.join(", ") || "none",
    "",
    "## Not counted (loaded as 0: out of stock, Notify me shown)",
    result.notCounted.join(", ") || "none",
    "",
    "## Counted vs ERP: difference over 20% (recount, #80)",
    "| SKU | Counted | ERP |",
    "|---|---|---|",
    ...diffs.map((d) => `| ${d.sku} | ${d.counted} | ${d.erp} |`),
    "",
    "Sign-off (stock owner): ____________________  Date: __________",
    "",
  ].join("\n");
  write(join(outDir, "stock_count.json"), JSON.stringify(result.levels, null, 1) + "\n", dryRun);
  write(join(outDir, "stock-count-report.md"), report, dryRun);
  console.log(
    `${counted} counted, ${result.notCounted.length} not counted (0), ${result.recount.length} to recount, ${result.issues.length} row problems, ${diffs.length} big differences`,
  );
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
