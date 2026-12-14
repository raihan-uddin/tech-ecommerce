import { parseCsv } from "./redirects-import";
import { CHECK_REASONS, NOTE_MAX, type CheckReason } from "./product-checks";

/** One line of the flag file: `handle,reasons,note,draft` (reasons separated by `|`). */
export type CheckRow = {
  line: number;
  handle: string;
  reasons: CheckReason[];
  note: string | undefined;
  draft: boolean;
};

const TRUE = new Set(["true", "yes", "y", "1", "draft"]);
const FALSE = new Set(["", "false", "no", "n", "0"]);

/** Reads the CSV; every problem is a line-numbered message, nothing is thrown. */
export function parseCheckCsv(csv: string): { rows: CheckRow[]; errors: string[] } {
  const parsed = parseCsv(csv);
  const errors: string[] = [];
  const header = parsed[0];
  const names = header?.cells.map((c) => c.trim().toLowerCase()) ?? [];
  if (!names.includes("handle") || !names.includes("reasons")) {
    return {
      rows: [],
      errors: ["The first line must name the columns: handle,reasons,note,draft."],
    };
  }
  const col = (cells: string[], name: string) => (cells[names.indexOf(name)] ?? "").trim();
  const rows: CheckRow[] = [];
  const seen = new Set<string>();
  for (const { line, cells } of parsed.slice(1)) {
    const handle = col(cells, "handle");
    const problems: string[] = [];
    if (!handle) problems.push("no handle");
    else if (seen.has(handle)) problems.push(`handle ${handle} appears twice`);
    seen.add(handle);
    const reasons = col(cells, "reasons")
      .split("|")
      .map((r) => r.trim())
      .filter(Boolean);
    const bad = reasons.filter((r) => !(CHECK_REASONS as readonly string[]).includes(r));
    if (reasons.length === 0) problems.push("no reasons");
    if (bad.length) problems.push(`unknown reason ${bad.join(", ")}`);
    const note = col(cells, "note");
    if (note.length > NOTE_MAX) problems.push(`note is longer than ${NOTE_MAX} characters`);
    const draftText = col(cells, "draft").toLowerCase();
    if (!TRUE.has(draftText) && !FALSE.has(draftText))
      problems.push(`draft "${draftText}" is not yes or no`);
    if (problems.length) {
      errors.push(`line ${line}: ${problems.join("; ")}`);
      continue;
    }
    rows.push({
      line,
      handle,
      reasons: [...new Set(reasons)] as CheckReason[],
      note: note || undefined,
      draft: TRUE.has(draftText),
    });
  }
  return { rows, errors };
}
