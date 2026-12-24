import { internalWording } from "./internal-wording.ts";
import { NAME_MAX } from "./overrides.ts";
import { safetyWording } from "./safety-wording.ts";

/**
 * One product's own approved text (`clients/<id>/import/copy.csv`), for a shop that sells another
 * shop's catalogue under its own words (owner, 12 Dec 2026). No prices.
 */
export type OwnCopy = {
  /** The store name; empty in the file keeps the catalogue's name. */
  name?: string;
  short_description: string;
  key_specs: Record<string, string>;
  features: string[];
};

export class CopyError extends Error {
  override name = "CopyError";
}

/** The columns of copy.csv, in this order. */
export const COPY_COLUMNS = [
  "erp_id",
  "name",
  "short_description",
  "key_specs",
  "features",
  "approved",
] as const;

/** `Label: value; Label: value` → { Label: "value" } (the review sheets' format). */
export function parseKeySpecs(text: string, where: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of text.split(";").map((s) => s.trim())) {
    if (!part) continue;
    const at = part.indexOf(":");
    const label = at > 0 ? part.slice(0, at).trim() : "";
    const value = at > 0 ? part.slice(at + 1).trim() : "";
    if (!label || !value) throw new CopyError(`${where}: key spec "${part}" is not "Label: value"`);
    if (label in out) throw new CopyError(`${where}: key spec "${label}" given twice`);
    out[label] = value;
  }
  return out;
}

/** `a; b; c` → ["a", "b", "c"]. */
export const parseFeatures = (text: string) =>
  text
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * Parse copy.csv: one row per product, approved text only. Fails on anything it cannot apply
 * exactly: a missing column, an ERP id not in the extract (stale), a product given twice, an empty
 * short description, internal wording (`internal-wording.ts`), a safety promise (`safety-wording.ts`), a name over the length limit, a malformed key spec, or a row without the
 * approval date (`approved`, YYYY-MM-DD: when the owner approved it).
 */
export function loadOwnCopy(
  rows: Record<string, string>[],
  erpIds: Set<number>,
  file = "copy.csv",
): Map<number, OwnCopy> {
  const out = new Map<number, OwnCopy>();
  const missing = rows[0] ? COPY_COLUMNS.filter((c) => !(c in rows[0]!)) : [];
  if (missing.length) throw new CopyError(`${file}: missing column(s) ${missing.join(", ")}`);
  rows.forEach((row, i) => {
    const where = `${file} line ${i + 2}`;
    const id = Number(row.erp_id);
    if (!Number.isInteger(id) || !erpIds.has(id))
      throw new CopyError(`${where}: ERP id "${row.erp_id}" is not in the ERP extract`);
    if (out.has(id)) throw new CopyError(`${where}: ERP id ${id} given twice`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.approved?.trim() ?? ""))
      throw new CopyError(`${where}: "approved" must be the approval date (YYYY-MM-DD)`);
    const name = row.name?.trim() ?? "";
    if (name.length > NAME_MAX)
      throw new CopyError(`${where}: name is longer than ${NAME_MAX} characters`);
    const short = row.short_description?.trim() ?? "";
    if (!short) throw new CopyError(`${where}: short_description is empty`);
    for (const field of ["name", "short_description", "key_specs", "features"] as const) {
      const bad = internalWording(row[field] ?? "");
      if (bad) throw new CopyError(`${where}: ${field} has internal wording ("${bad}"), see #112`);
      const promise = safetyWording(row[field] ?? "");
      if (promise)
        throw new CopyError(`${where}: ${field} has a safety promise ("${promise}"), see #1874`);
    }
    out.set(id, {
      ...(name ? { name } : {}),
      short_description: short,
      key_specs: parseKeySpecs(row.key_specs ?? "", where),
      features: parseFeatures(row.features ?? ""),
    });
  });
  return out;
}

/** One copy.csv row as written. */
export type CopyRow = Record<(typeof COPY_COLUMNS)[number], string>;

/** The owner's review sheet columns (data/<id>/review/description-review-batchNN.csv). */
const REVIEW = {
  sku: "sku",
  name: "product name",
  short: "short description",
  specs: "key specs",
  features: "features",
  ok: "OK? (yes / fix)",
} as const;

/**
 * Copy rows from the owner's review sheets: rows marked `yes` only. A `fix` row needs its
 * corrections written in first, so it is listed, never copied. The sheet's SKU is the shared
 * catalogue's; `skuPrefix` (import.json) gives this shop's SKU for it.
 */
export function copyFromReview(
  review: Record<string, string>[],
  erpIdBySku: Map<string, number>,
  mapSku: (sku: string) => string,
  approved: string,
): { rows: CopyRow[]; fix: string[]; unknown: string[] } {
  const rows: CopyRow[] = [];
  const fix: string[] = [];
  const unknown: string[] = [];
  for (const r of review) {
    const ok = (r[REVIEW.ok] ?? "").trim().toLowerCase();
    const sku = (r[REVIEW.sku] ?? "").trim();
    if (!ok) continue;
    if (ok !== "yes") {
      fix.push(sku);
      continue;
    }
    const erpId = erpIdBySku.get(sku) ?? erpIdBySku.get(mapSku(sku));
    if (erpId === undefined) {
      unknown.push(sku);
      continue;
    }
    rows.push({
      erp_id: String(erpId),
      name: (r[REVIEW.name] ?? "").trim(),
      short_description: (r[REVIEW.short] ?? "").trim(),
      key_specs: (r[REVIEW.specs] ?? "").trim(),
      features: (r[REVIEW.features] ?? "").trim(),
      approved,
    });
  }
  return { rows, fix, unknown };
}

/** Existing copy.csv rows with new approvals laid over them (a product's newest approval wins). */
export function layerCopyRows(existing: CopyRow[], added: CopyRow[]): CopyRow[] {
  const byId = new Map(existing.map((r) => [r.erp_id, r]));
  for (const r of added) byId.set(r.erp_id, r);
  return [...byId.values()].sort((a, b) => Number(a.erp_id) - Number(b.erp_id));
}

const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export const toCopyCsv = (rows: CopyRow[]) =>
  [COPY_COLUMNS.join(","), ...rows.map((r) => COPY_COLUMNS.map((c) => cell(r[c])).join(","))].join(
    "\n",
  ) + "\n";
