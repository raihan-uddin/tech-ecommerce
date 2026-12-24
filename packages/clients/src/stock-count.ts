/**
 * Stock count sheet rules shared by the go-live count tool (packages/catalogue-import, #629) and
 * the admin stock count upload (backend, #318): one CSV reader and one set of row checks, so a
 * sheet is judged the same way wherever it is loaded. Pure functions; no `import.meta` here: the
 * backend's Jest loads this file.
 */

/** Minimal RFC 4180 CSV parser (quoted fields, "" escapes, CRLF). Returns rows keyed by header. */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim() !== ""));
  if (!header) return [];
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), r[i] ?? ""])));
}

/** One sheet row as typed by staff; `line` is its line in the file (the header is line 1). */
export type CountRow = { line: number; sku: string; location: string; quantity: string };

/** The sheet's columns by header name, any case: `sku`, `location`, `quantity` or `counted qty`. */
export function toCountRows(records: { line: number; data: Record<string, string> }[]): CountRow[] {
  const pick = (r: Record<string, string>, ...names: string[]) => {
    for (const [k, v] of Object.entries(r)) {
      if (names.includes(k.trim().toLowerCase())) return v ?? "";
    }
    return "";
  };
  return records.map(({ line, data }) => ({
    line,
    sku: pick(data, "sku"),
    location: pick(data, "location"),
    quantity: pick(data, "quantity", "counted qty"),
  }));
}

/** Rows of a count CSV (a leading byte-order mark, as Excel writes, is ignored). */
export function countRowsFromCsv(text: string): CountRow[] {
  return toCountRows(
    parseCsv(text.replace(/^\uFEFF/, "")).map((data, i) => ({ line: i + 2, data })),
  );
}

export type CountProblem =
  | "unknown_sku"
  | "not_published"
  | "negative"
  | "not_a_whole_number"
  | "too_large"
  | "duplicate_sku"
  | "wrong_location"
  | "ambiguous_location";

export type CountIssue = { line: number; sku: string; problem: CountProblem; value: string };

export type CountLocation = { id: string; name: string };
/** `location` is the name, `location_id` what tells two locations with one name apart. */
export type CountedRow = {
  line: number;
  sku: string;
  location: string;
  location_id: string;
  quantity: number;
};

/** The most that can be counted for one product at one location. */
export const MAX_COUNT_QUANTITY = 1_000_000;

/**
 * Checks filled sheet rows. Rows never create products. A blank quantity means "not counted" and
 * is skipped; a SKU filled twice for the same location is a problem (all those rows rejected);
 * quantities are whole numbers from 0 (digits only) to MAX_COUNT_QUANTITY. The location may be left
 * blank when there is only one; otherwise it must be the ID or the name (any case) of one of
 * `locations`. A name that more than one location has is a problem (`ambiguous_location`): only the
 * ID says which one is meant. A rejected row is never counted as 0. The result depends only on the inputs.
 *
 * `skuStatus` says whether a SKU can be counted; `problems` lists the SKUs with a rejected row.
 */
export function checkCountRows(
  rows: CountRow[],
  skuStatus: (sku: string) => "ok" | "unknown_sku" | "not_published",
  locations: readonly CountLocation[],
): { counted: CountedRow[]; issues: CountIssue[]; problems: Set<string> } {
  const issues: CountIssue[] = [];
  const filled = new Map<string, { row: CountRow; found: CountLocation[] }[]>();
  for (const r of rows) {
    const sku = r.sku.trim();
    const value = r.quantity.trim();
    if (!sku) continue;
    const status = skuStatus(sku);
    if (status !== "ok") {
      issues.push({ line: r.line, sku, problem: status, value });
      continue;
    }
    if (value === "") continue;
    const where = r.location.trim();
    const byId = locations.filter((l) => l.id === where);
    const found = byId.length
      ? byId
      : locations.filter((l) =>
          where ? l.name.toLowerCase() === where.toLowerCase() : locations.length === 1,
        );
    const key = `${sku}\n${found.length === 1 ? found[0]!.id : where.toLowerCase()}`;
    const row = { ...r, sku, location: where, quantity: value };
    filled.set(key, [...(filled.get(key) ?? []), { row, found }]);
  }
  const counted: CountedRow[] = [];
  const problems = new Set<string>();
  const reject = (r: CountRow, problem: CountProblem, value: string) => {
    issues.push({ line: r.line, sku: r.sku, problem, value });
    problems.add(r.sku);
  };
  for (const list of filled.values()) {
    if (list[0]!.found.length > 1) {
      for (const { row } of list) reject(row, "ambiguous_location", row.location);
      continue;
    }
    if (list.length > 1) {
      for (const { row } of list) reject(row, "duplicate_sku", row.quantity);
      continue;
    }
    const { row, found } = list[0]!;
    const location = found[0];
    if (!location) reject(row, "wrong_location", row.location);
    else if (/^\d+$/.test(row.quantity)) {
      const quantity = Number(row.quantity);
      if (quantity > MAX_COUNT_QUANTITY) reject(row, "too_large", row.quantity);
      else {
        const { id: location_id, name } = location;
        counted.push({ line: row.line, sku: row.sku, location: name, location_id, quantity });
      }
    } else {
      reject(row, /^-\d+$/.test(row.quantity) ? "negative" : "not_a_whole_number", row.quantity);
    }
  }
  issues.sort((a, b) => a.line - b.line);
  counted.sort((a, b) => a.line - b.line);
  return { counted, issues, problems };
}
