import { createHash } from "node:crypto";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { sellableLocations } from "./stock-state";

/**
 * Stock count upload (#318): a `sku,location,quantity` CSV sets the stocked quantity of many
 * products at once. The CSV reader and row rules are the go-live count tool's (#629), shared in
 * `@technova/clients/stock-count` (TypeScript ESM, required by a non-literal specifier like
 * lib/settings/schemas.ts). Only rows in the file change; a product that is not in the file keeps
 * its stock.
 */
type Row = { line: number; sku: string; location: string; quantity: string };
type Counted = { line: number; sku: string; location: string; quantity: number };
type Issue = { line: number; sku: string; problem: string; value: string };
type CountPackage = {
  countRowsFromCsv(text: string): Row[];
  checkCountRows(
    rows: Row[],
    skuStatus: (sku: string) => "ok" | "unknown_sku",
    locations: readonly string[],
  ): { counted: Counted[]; issues: Issue[] };
};
const specifier: string = "@technova/clients/stock-count";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require(specifier) as CountPackage;

/** Columns of the template; staff fill `quantity`. Extra columns in an upload are ignored. */
export const TEMPLATE_COLUMNS = ["sku", "location", "quantity", "name"] as const;
export const MAX_ROWS = 5000;

/** Shown to staff (বাংলা in src/admin/lib/sdk.ts). */
export const STOCK_MOVED_MESSAGE =
  "Stock has changed since the preview. Count the products that were sold or received again, then upload.";

export type CountChange = {
  line: number;
  sku: string;
  title: string;
  location: string;
  inventory_item_id: string;
  location_id: string;
  /** null = the product has no stock level at this location yet (one is created). */
  level_id: string | null;
  from: number;
  to: number;
};

export type CountPreview = {
  locations: string[];
  /** The names of the locations the shop does not sell from (issue 1761). */
  not_sold: string[];
  /** Rows with a SKU and a quantity. */
  counted: number;
  changes: CountChange[];
  /** Rows whose stock already is the counted number. */
  unchanged: number;
  correct: { sku: string; location: string }[];
  /** Rejected rows: never applied. `stock_not_tracked` = the product's stock is not managed. */
  issues: Issue[];
  /** Ties an apply to this exact diff: stock that moved in between is noticed (409). */
  token: string;
};

type Variant = {
  sku: string;
  manage_inventory?: boolean | null;
  product?: { title?: string } | null;
  inventory_items?: {
    inventory_item_id: string;
    inventory?: {
      location_levels?: { id: string; location_id: string; stocked_quantity?: unknown }[] | null;
    } | null;
  }[];
};

/** The diff a count CSV would make (current → counted). Reads only; the same file gives the same result. */
export async function previewStockCount(
  container: MedusaContainer,
  csv: string,
): Promise<CountPreview> {
  const rows = pkg.countRowsFromCsv(csv).filter((r) => r.sku.trim());
  if (!rows.length) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      "No rows found. The file needs a header line with sku and quantity columns.",
    );
  }
  if (rows.length > MAX_ROWS) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Too many rows: ${rows.length}. Upload at most ${MAX_ROWS} at a time.`,
    );
  }
  const [locations, sellable] = await Promise.all([
    container.resolve(Modules.STOCK_LOCATION).listStockLocations({}, { select: ["id", "name"] }),
    sellableLocations(container),
  ]);
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: [
      "sku",
      "manage_inventory",
      "product.title",
      "inventory_items.inventory_item_id",
      "inventory_items.inventory.location_levels.id",
      "inventory_items.inventory.location_levels.location_id",
      "inventory_items.inventory.location_levels.stocked_quantity",
    ],
    filters: { sku: [...new Set(rows.map((r) => r.sku.trim()))] },
  });
  const bySku = new Map((data as Variant[]).map((v) => [v.sku, v]));
  const checked = pkg.checkCountRows(
    rows,
    (sku) => (bySku.has(sku) ? "ok" : "unknown_sku"),
    locations.map((l) => l.name),
  );
  const issues = [...checked.issues];
  const changes: CountChange[] = [];
  const correct: CountPreview["correct"] = [];
  for (const c of checked.counted) {
    const v = bySku.get(c.sku)!;
    const items = v.inventory_items ?? [];
    // Launch products have one inventory item each; kits are not counted here.
    if (v.manage_inventory === false || items.length !== 1) {
      issues.push({
        line: c.line,
        sku: c.sku,
        problem: "stock_not_tracked",
        value: String(c.quantity),
      });
      continue;
    }
    const location = locations.find((l) => l.name === c.location)!;
    const level = items[0]!.inventory?.location_levels?.find((l) => l.location_id === location.id);
    const from = Number(level?.stocked_quantity ?? 0);
    if (from === c.quantity) {
      correct.push({ sku: c.sku, location: location.name });
      continue;
    }
    changes.push({
      line: c.line,
      sku: c.sku,
      title: v.product?.title ?? "",
      location: location.name,
      inventory_item_id: items[0]!.inventory_item_id,
      location_id: location.id,
      level_id: level?.id ?? null,
      from,
      to: c.quantity,
    });
  }
  issues.sort((a, b) => a.line - b.line);
  const token = createHash("sha256")
    .update(JSON.stringify(changes.map((c) => [c.inventory_item_id, c.location_id, c.from, c.to])))
    .digest("hex");
  return {
    locations: locations.map((l) => l.name),
    not_sold: locations.filter((l) => sellable && !sellable.has(l.id)).map((l) => l.name),
    counted: checked.counted.length,
    changes,
    unchanged: correct.length,
    correct,
    issues,
    token,
  };
}

const csvCell = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/**
 * The count sheet as CSV: one row per product with tracked stock and a SKU, per stock location,
 * quantity empty (a blind count: current stock is not shown).
 */
export async function stockCountTemplate(container: MedusaContainer): Promise<string> {
  const locations = await container
    .resolve(Modules.STOCK_LOCATION)
    .listStockLocations({}, { select: ["name"], order: { name: "ASC" } });
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["sku", "manage_inventory", "product.title"],
    filters: {},
  });
  const variants = (data as Variant[])
    .filter((v) => v.sku && v.manage_inventory !== false)
    .sort((a, b) => a.sku.localeCompare(b.sku, "en"));
  const lines = [TEMPLATE_COLUMNS.join(",")];
  for (const l of locations) {
    for (const v of variants) {
      lines.push([v.sku, l.name, "", v.product?.title ?? ""].map(csvCell).join(","));
    }
  }
  return lines.join("\n") + "\n";
}
