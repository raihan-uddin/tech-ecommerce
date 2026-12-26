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
type Location = { id: string; name: string };
type Counted = { line: number; sku: string; location_id: string; quantity: number };
type Issue = { line: number; sku: string; problem: string; value: string };
type CountPackage = {
  countRowsFromCsv(text: string): Row[];
  checkCountRows(
    rows: Row[],
    skuStatus: (sku: string) => "ok" | "unknown_sku",
    locations: readonly Location[],
  ): { counted: Counted[]; issues: Issue[] };
};
const specifier: string = "@technova/clients/stock-count";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pkg = require(specifier) as CountPackage;

/** Columns of the template; staff fill `quantity`. Extra columns in an upload are ignored. */
export const TEMPLATE_COLUMNS = ["sku", "location", "quantity", "name"] as const;
export const MAX_ROWS = 5000;

/** Shown to staff, like the message below (বাংলা in src/admin/lib/sdk.ts). */
export const ambiguousLocationMessage = (line: number, name: string) =>
  `Line ${line}: more than one location is called "${name}". Nothing was read. Write the location's ID in the location column (the last part of the address of its page in Settings, Locations & Shipping), or give the locations different names.`;
/**
 * The file names a location that more than one location could be; its message is for staff.
 * `location_ids`: the locations of the rows that could be read.
 */
export class AmbiguousLocationError extends MedusaError {
  constructor(
    line: number,
    name: string,
    readonly location_ids: string[],
  ) {
    super(MedusaError.Types.INVALID_DATA, ambiguousLocationMessage(line, name));
  }
}
export const STOCK_MOVED_MESSAGE =
  "Stock has changed since the preview. Count the products that were sold or received again, then upload.";

export type CountChange = {
  line: number;
  sku: string;
  title: string;
  /** The name staff see; with its ID when another location has the same name. */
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
  /** The IDs of the locations the shop does not sell from (issue 1761). */
  not_sold: string[];
  /** Rows with a SKU and a quantity. */
  counted: number;
  changes: CountChange[];
  /** Rows whose stock already is the counted number. */
  unchanged: number;
  correct: { sku: string; location: string; location_id: string }[];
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

/**
 * Says of a location whether its name can mean another one: another has the same name (any case),
 * or an ID that is this name (an upload looks for the ID first).
 */
function sharesName(locations: Location[]) {
  const count = new Map<string, number>();
  for (const { name } of locations) {
    count.set(name.toLowerCase(), (count.get(name.toLowerCase()) ?? 0) + 1);
  }
  return ({ id, name }: Location) =>
    count.get(name.toLowerCase())! > 1 ||
    locations.some((other) => other.id !== id && other.id === name.trim());
}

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
    locations,
  );
  // Which location is meant cannot be known, so nothing of the file is used (issue 1813).
  const unclear = checked.issues.find((i) => i.problem === "ambiguous_location");
  if (unclear) {
    throw new AmbiguousLocationError(
      unclear.line,
      unclear.value,
      checked.counted.map((c) => c.location_id),
    );
  }
  const shared = sharesName(locations);
  const byId = new Map(
    locations.map((l) => [l.id, shared(l) ? `${l.name} (${l.id})` : l.name] as const),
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
    const { location_id } = c;
    const location = byId.get(location_id)!;
    const level = items[0]!.inventory?.location_levels?.find((l) => l.location_id === location_id);
    const from = Number(level?.stocked_quantity ?? 0);
    if (from === c.quantity) {
      correct.push({ sku: c.sku, location, location_id });
      continue;
    }
    changes.push({
      line: c.line,
      sku: c.sku,
      title: v.product?.title ?? "",
      location,
      inventory_item_id: items[0]!.inventory_item_id,
      location_id,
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
    not_sold: locations.filter((l) => sellable && !sellable.has(l.id)).map((l) => l.id),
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
 * quantity empty (a blind count: current stock is not shown). Locations that share a name are
 * written by ID, which the upload needs to tell them apart.
 */
export async function stockCountTemplate(container: MedusaContainer): Promise<string> {
  const locations = await container
    .resolve(Modules.STOCK_LOCATION)
    .listStockLocations({}, { select: ["id", "name"], order: { name: "ASC" } });
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product_variant",
    fields: ["sku", "manage_inventory", "product.title"],
    filters: {},
  });
  const variants = (data as Variant[])
    .filter((v) => v.sku && v.manage_inventory !== false)
    .sort((a, b) => a.sku.localeCompare(b.sku, "en"));
  const lines = [TEMPLATE_COLUMNS.join(",")];
  const shared = sharesName(locations);
  for (const l of locations) {
    const location = shared(l) ? l.id : l.name;
    for (const v of variants) {
      lines.push([v.sku, location, "", v.product?.title ?? ""].map(csvCell).join(","));
    }
  }
  return lines.join("\n") + "\n";
}
