// CSV import of redirects (issue 517): the old site's URL map as `from,to,type`. Pure rules: a
// parser and a planner that checks every row the way the admin form does (same normalising, same
// refusals, one hop, no loops) and reports each refused row with its line number. The workflow
// that writes the accepted rows is in workflows/redirect/redirect-import.ts.

import {
  canRedirectFrom,
  followRedirectTarget,
  hasLocalePrefix,
  normalizeRedirectPath,
  redirectLoops,
} from "./redirects";

export const MAX_IMPORT_ROWS = 2000;
export const MAX_IMPORT_CHARS = 400_000;

export type CsvRow = { line: number; cells: string[] };

/**
 * Splits CSV text into rows of cells (RFC 4180 as far as a URL list needs: commas, double quotes,
 * "" inside quotes, CRLF or LF, a byte-order mark). Blank lines are skipped; `line` is the line
 * number in the file where the row starts, counting from 1.
 */
export function parseCsv(text: string): CsvRow[] {
  const rows: CsvRow[] = [];
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim() !== "")) rows.push({ line: rowLine, cells });
    cells = [];
    cell = "";
  };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
    } else if (ch === '"' && cell === "") {
      quoted = true;
    } else if (ch === ",") {
      cells.push(cell);
      cell = "";
    } else if (ch === "\r" && src[i + 1] === "\n") {
      // The \n ends the row.
    } else if (ch === "\n" || ch === "\r") {
      endRow();
      line++;
      rowLine = line;
    } else {
      cell += ch;
    }
  }
  if (cell !== "" || cells.length) endRow();
  return rows;
}

const HEADER = new Set(["from", "from_path", "old", "old_path", "source"]);

export type ImportRow = { line: number; from: string; to: string; type: string };

/** The data rows of a parsed file: the header row (if there is one) is dropped, cells trimmed. */
export function toImportRows(rows: readonly CsvRow[]): ImportRow[] {
  const data =
    rows.length && HEADER.has((rows[0]!.cells[0] ?? "").trim().toLowerCase())
      ? rows.slice(1)
      : rows;
  return data.map((r) => ({
    line: r.line,
    from: (r.cells[0] ?? "").trim(),
    to: (r.cells[1] ?? "").trim(),
    type: (r.cells[2] ?? "").trim() || "301",
  }));
}

export type ExistingRule = { id: string; from_path: string; to_path: string | null; type: string };
export type RowError = { line: number; from: string; message: string };
export type ImportPlan = {
  /** New rules, in file order. A 301's `to_path` is already collapsed to one hop. */
  create: { line: number; from_path: string; to_path: string | null; type: "301" | "410" }[];
  /** Saved 301 rules whose target moved because a row changed where they lead. */
  update: { id: string; from_path: string; before: string; to_path: string }[];
  errors: RowError[];
};

/**
 * Checks the rows one by one against the rules already saved and the rows accepted before them.
 * A refused row is reported and skipped; the others are kept (not all-or-nothing). `room` is how
 * many more rules the list can hold.
 */
export function planRedirectImport(
  existing: readonly ExistingRule[],
  rows: readonly ImportRow[],
  locales: readonly string[],
  room: number,
): ImportPlan {
  type State = {
    id: string | null;
    from: string;
    to: string | null;
    type: "301" | "410";
    line: number;
    before?: string;
  };
  const state = new Map<string, State>();
  for (const r of existing) {
    state.set(r.from_path, {
      id: r.id,
      from: r.from_path,
      to: r.type === "410" ? null : r.to_path,
      type: r.type === "410" ? "410" : "301",
      line: 0,
    });
  }
  const errors: RowError[] = [];
  let accepted = 0;
  const refuse = (row: ImportRow, message: string) =>
    errors.push({ line: row.line, from: row.from, message });
  const rules301 = () =>
    [...state.values()]
      .filter((s) => s.type === "301" && s.to)
      .map((s) => ({ from_path: s.from, to_path: s.to! }));

  for (const row of rows) {
    if (row.type !== "301" && row.type !== "410") {
      refuse(row, `The type must be 301 or 410, not "${row.type}".`);
      continue;
    }
    const from = normalizeRedirectPath(row.from);
    if (!from) {
      refuse(
        row,
        "The old path is not a path on this site (it must start with / and have no domain, ? or #).",
      );
      continue;
    }
    if (!canRedirectFrom(from)) {
      refuse(row, "This old path cannot be redirected (home page or a system path).");
      continue;
    }
    if (from.split("/").at(-1)!.includes(".")) {
      refuse(row, "Old paths that end in a file name (with a dot) cannot be redirected.");
      continue;
    }
    if (hasLocalePrefix(from, locales)) {
      refuse(
        row,
        `Leave out the language prefix (/${locales.join(", /")}): one rule covers every language.`,
      );
      continue;
    }
    if (state.has(from)) {
      refuse(row, "This old path already has a redirect or a 'gone' rule.");
      continue;
    }
    if (accepted >= room) {
      refuse(row, "The redirect list is full.");
      continue;
    }
    if (row.type === "410") {
      if (row.to) {
        refuse(row, "A page that is gone has no new path: leave the second column empty.");
        continue;
      }
      state.set(from, { id: null, from, to: null, type: "410", line: row.line });
      accepted++;
      continue;
    }
    const to = normalizeRedirectPath(row.to);
    if (!to) {
      refuse(row, "The new path is missing or is not a path on this site.");
      continue;
    }
    if (hasLocalePrefix(to, locales)) {
      refuse(row, `Leave out the language prefix (/${locales.join(", /")}) in the new path too.`);
      continue;
    }
    if (from === to) {
      refuse(row, "The old and the new path are the same.");
      continue;
    }
    const current = rules301();
    if (redirectLoops(current, from, to)) {
      refuse(
        row,
        "This redirect would make a loop with the ones already saved or listed above it.",
      );
      continue;
    }
    // One hop: lead straight to the final target, and point every rule that led here there too.
    const byFrom = new Map(current.map((r) => [r.from_path, r]));
    const finalTo = followRedirectTarget(byFrom, to, from);
    for (const s of state.values()) {
      if (s.type === "301" && s.to === from) {
        if (s.id && s.before === undefined) s.before = s.to;
        s.to = finalTo;
      }
    }
    state.set(from, { id: null, from, to: finalTo, type: "301", line: row.line });
    accepted++;
  }

  const create: ImportPlan["create"] = [];
  const update: ImportPlan["update"] = [];
  for (const s of state.values()) {
    if (!s.id) create.push({ line: s.line, from_path: s.from, to_path: s.to, type: s.type });
    else if (s.before !== undefined && s.to && s.to !== s.before) {
      update.push({ id: s.id, from_path: s.from, before: s.before, to_path: s.to });
    }
  }
  create.sort((a, b) => a.line - b.line);
  return { create, update, errors };
}
