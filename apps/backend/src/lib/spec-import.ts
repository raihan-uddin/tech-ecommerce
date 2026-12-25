import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { DOOR_FACTS_MESSAGE, isDoorAttribute } from "./builder/attribute-rules";
import { ATTRIBUTE_MODULE } from "../modules/attribute";
import type AttributeModuleService from "../modules/attribute/service";
import { toTypedValue, type AttributeDef } from "../modules/attribute/typed-value";
import { parseCsv, type CsvRow } from "./redirects-import";

// Spec CSV import (issue 1080): staff update product spec values in bulk. One row per product,
// found by `handle` or `sku` (first column); one column per attribute key. Rules per cell:
//   empty       leave the value as it is
//   -           clear the value
//   a|b         several values of an enum_multi attribute
//   yes/no      boolean (also true/false, 1/0, y/n)
// Each value is checked like the product's spec editor (typed-value.ts). A refused row comes back
// with its line and the reason and changes nothing; the other rows are saved through the same
// workflow as the editor (audited, search re-synced).

export const MAX_SPEC_ROWS = 2000;
export const MAX_SPEC_CHARS = 1_000_000;
/** The cell that clears a value. */
export const CLEAR = "-";

export type SpecKeyColumn = "handle" | "sku";

/** A value as the workflow takes it, or null = clear. */
export type SpecRaw = string | string[] | number | boolean | null;

export interface SpecRow {
  line: number;
  /** The product's handle or SKU, as written. */
  ref: string;
  values: Record<string, SpecRaw>;
}

/** A line that failed on our side; the cause is in the log. Bangla: `KNOWN_BN` in admin/lib/sdk.ts. */
export const ROW_NOT_SAVED = "Could not be saved. Try this line again later.";

export interface SpecRowError {
  line: number;
  ref: string;
  error: string;
}

const BOOL: Record<string, boolean> = {
  yes: true,
  y: true,
  true: true,
  "1": true,
  no: false,
  n: false,
  false: false,
  "0": false,
};

function fail(message: string): never {
  throw new MedusaError(MedusaError.Types.INVALID_DATA, message);
}

/**
 * The header: `handle` or `sku` first, then attribute keys, each once and each known. Any problem
 * refuses the whole file (400), since every row would be read wrong.
 */
export function readHeader(
  header: CsvRow | undefined,
  attributes: ReadonlyMap<string, AttributeDef>,
): { by: SpecKeyColumn; keys: string[] } {
  if (!header) fail("The file is empty");
  const cells = header.cells.map((c) => c.trim());
  const first = (cells[0] ?? "").toLowerCase();
  if (first !== "handle" && first !== "sku") {
    fail('The first column must be "handle" or "sku"');
  }
  const keys = cells.slice(1);
  if (!keys.length) fail("Add at least one attribute column after the first column");
  const blank = keys.findIndex((k) => !k);
  if (blank >= 0) fail(`Column ${blank + 2} has no attribute key`);
  const dup = keys.find((k, i) => keys.indexOf(k) !== i);
  if (dup) fail(`Column "${dup}" appears twice`);
  const unknown = keys.filter((k) => !attributes.has(k));
  if (unknown.length) fail(`Unknown attribute: ${unknown.join(", ")}`);
  return { by: first, keys };
}

/** One cell to the raw value the editor would send; undefined = leave as it is. */
export function cellValue(attr: AttributeDef, cell: string): SpecRaw | undefined {
  const v = cell.trim();
  if (!v) return undefined;
  if (v === CLEAR) return null;
  switch (attr.type) {
    case "enum_multi":
      return v
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
    case "boolean": {
      const b = BOOL[v.toLowerCase()];
      return b === undefined ? v : b;
    }
    case "number":
      return v.replace(/,/g, "");
    default:
      return v;
  }
}

/**
 * The data rows, each checked on its own: a value that does not fit its attribute (type, options)
 * makes the row an error. Rows that change nothing are left out.
 */
export function readRows(
  data: readonly CsvRow[],
  keys: readonly string[],
  attributes: ReadonlyMap<string, AttributeDef>,
): { rows: SpecRow[]; errors: SpecRowError[] } {
  const rows: SpecRow[] = [];
  const errors: SpecRowError[] = [];
  for (const r of data) {
    const ref = (r.cells[0] ?? "").trim();
    if (!ref) {
      errors.push({ line: r.line, ref, error: "The first cell is empty" });
      continue;
    }
    if (r.cells.length > keys.length + 1) {
      errors.push({ line: r.line, ref, error: "More cells than columns" });
      continue;
    }
    const values: Record<string, SpecRaw> = {};
    let error: string | null = null;
    for (const [i, key] of keys.entries()) {
      const attr = attributes.get(key)!;
      const raw = cellValue(attr, r.cells[i + 1] ?? "");
      if (raw === undefined) continue;
      if (raw !== null) {
        try {
          toTypedValue(attr, raw);
        } catch (err) {
          error = err instanceof Error ? err.message : String(err);
          break;
        }
      }
      values[key] = raw;
    }
    if (error) errors.push({ line: r.line, ref, error });
    else if (Object.keys(values).length) rows.push({ line: r.line, ref, values });
  }
  return { rows, errors };
}

/** The product's values after the row: current values, the row's changes on top, clears removed. */
export function mergeValues(
  current: Readonly<Record<string, SpecRaw>>,
  changes: Readonly<Record<string, SpecRaw>>,
): Record<string, Exclude<SpecRaw, null>> {
  const merged: Record<string, SpecRaw> = { ...current, ...changes };
  return Object.fromEntries(
    Object.entries(merged).filter((e): e is [string, Exclude<SpecRaw, null>] => e[1] !== null),
  );
}

/** Values in a comparable form: keys sorted, numbers as numbers, lists sorted. */
export function sameValues(
  a: Readonly<Record<string, SpecRaw>>,
  b: Readonly<Record<string, SpecRaw>>,
  attributes: ReadonlyMap<string, AttributeDef>,
): boolean {
  const norm = (values: Readonly<Record<string, SpecRaw>>) =>
    JSON.stringify(
      Object.keys(values)
        .sort()
        .map((k) => {
          const v = values[k];
          if (attributes.get(k)?.type === "number" && v !== null) return [k, Number(v)];
          if (Array.isArray(v)) return [k, [...v].sort()];
          return [k, v];
        }),
    );
  return norm(a) === norm(b);
}

export interface SpecPlanItem {
  line: number;
  ref: string;
  product_id: string;
  /** The full set of values to save (the editor's full replace). */
  values: Record<string, Exclude<SpecRaw, null>>;
}

export interface SpecPlan {
  updates: SpecPlanItem[];
  errors: SpecRowError[];
  /** Rows whose values are already as written. */
  unchanged: number;
}

type StoredValue = {
  product_id: string;
  attribute: { key: string };
  value_text: string | null;
  value_list: string[] | null;
  value_number: unknown;
  value_bool: boolean | null;
};

const rawOf = (v: StoredValue): SpecRaw =>
  v.value_list ??
  v.value_text ??
  (v.value_number !== null && v.value_number !== undefined ? Number(v.value_number) : null) ??
  v.value_bool;

/** Reads the file and works out every product's new values; writes nothing. */
export async function planSpecImport(
  container: MedusaContainer,
  csv: string,
  mayEditDoorFacts: boolean,
): Promise<SpecPlan> {
  const parsed = parseCsv(csv);
  if (parsed.length - 1 > MAX_SPEC_ROWS) fail(`At most ${MAX_SPEC_ROWS} rows per file`);
  const service = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const defs = await service.listAttributes({}, { select: ["id", "key", "type", "options"] });
  const attributes = new Map(defs.map((a) => [a.key, a as unknown as AttributeDef]));
  const { by, keys } = readHeader(parsed[0], attributes);
  if (!mayEditDoorFacts && keys.some(isDoorAttribute)) {
    throw new MedusaError(MedusaError.Types.FORBIDDEN, DOOR_FACTS_MESSAGE);
  }
  const { rows, errors } = readRows(parsed.slice(1), keys, attributes);

  // Products by handle, or by any variant's SKU.
  const refs = [...new Set(rows.map((r) => r.ref))];
  const productOf = new Map<string, string>();
  if (refs.length) {
    const query = container.resolve(ContainerRegistrationKeys.QUERY);
    if (by === "handle") {
      const { data } = await query.graph({
        entity: "product",
        fields: ["id", "handle"],
        filters: { handle: refs },
      });
      for (const p of data as { id: string; handle: string }[]) productOf.set(p.handle, p.id);
    } else {
      const { data } = await query.graph({
        entity: "product_variant",
        fields: ["sku", "product_id"],
        filters: { sku: refs },
      });
      for (const v of data as { sku: string | null; product_id: string }[]) {
        if (v.sku) productOf.set(v.sku, v.product_id);
      }
    }
  }

  const productIds = [...new Set(rows.flatMap((r) => productOf.get(r.ref) ?? []))];
  const stored = productIds.length
    ? ((await service.listProductAttributeValues(
        { product_id: productIds },
        { relations: ["attribute"] },
      )) as unknown as StoredValue[])
    : [];
  const currentOf = new Map<string, Record<string, SpecRaw>>();
  for (const v of stored) {
    const cur = currentOf.get(v.product_id) ?? {};
    cur[v.attribute.key] = rawOf(v);
    currentOf.set(v.product_id, cur);
  }

  const updates: SpecPlanItem[] = [];
  const seen = new Map<string, number>();
  let unchanged = 0;
  for (const r of rows) {
    const productId = productOf.get(r.ref);
    if (!productId) {
      errors.push({ line: r.line, ref: r.ref, error: `No product with ${by} "${r.ref}"` });
      continue;
    }
    const first = seen.get(productId);
    if (first !== undefined) {
      errors.push({ line: r.line, ref: r.ref, error: `The same product is on line ${first}` });
      continue;
    }
    seen.set(productId, r.line);
    const current = mergeValues(currentOf.get(productId) ?? {}, {});
    const values = mergeValues(current, r.values);
    if (sameValues(values, current, attributes)) {
      unchanged++;
      continue;
    }
    updates.push({ line: r.line, ref: r.ref, product_id: productId, values });
  }
  errors.sort((a, b) => a.line - b.line);
  return { updates, errors, unchanged };
}
