// Adding research batches (RESEARCH_BRIEF.md output) to the research file the import reads.
import type { Research } from "./merge.ts";
import { safetyProblem } from "./safety-problem.ts";

/** Category values allowed by RESEARCH_BRIEF.md. */
export const RESEARCH_CATEGORIES = [
  "HD Analog Camera",
  "IP Camera",
  "Wi-Fi Camera",
  "4G / Solar Camera",
  "PTZ Camera",
  "NVR",
  "DVR / XVR",
  "PoE Switch",
  "Network Switch",
  "Router & Wi-Fi",
  "Cable & Connectors",
  "Hard Disk & Storage",
  "Monitor & Display",
  "UPS & Power",
  "Intercom & Doorbell",
  "Access Control & Attendance",
  "PA & Sound System",
  "Smart TV & Media",
  "Projector",
  "Printer & Toner",
  "Computer Accessories",
  "CCTV Accessories",
  "Other",
];

/** Problems with one batch row; an empty list means the row can be added. */
export function researchProblems(row: Record<string, unknown>, clientDomains: string[]): string[] {
  const problems: string[] = [];
  const str = (k: string) => typeof row[k] === "string";
  if (!Number.isInteger(row.id)) problems.push("id is not an integer");
  for (const k of ["brand", "name", "category", "subcategory", "short_description", "notes"]) {
    if (!str(k)) problems.push(`${k} is not a string`);
  }
  // Unknown model number or source page = null (never invented).
  for (const k of ["model_number", "source_url"]) {
    if (row[k] !== null && !str(k)) problems.push(`${k} is not a string or null`);
  }
  if (!["high", "medium", "low"].includes(row.confidence as string))
    problems.push("bad confidence");
  if (typeof row.discontinued !== "boolean") problems.push("discontinued is not a boolean");
  if (!RESEARCH_CATEGORIES.includes(row.category as string))
    problems.push(`unknown category "${String(row.category)}"`);
  if (typeof row.key_specs !== "object" || row.key_specs === null || Array.isArray(row.key_specs)) {
    problems.push("key_specs is not an object");
  }
  if (!Array.isArray(row.features)) problems.push("features is not a list");
  if (
    row.image_url !== null &&
    !(str("image_url") && /^https:\/\//.test(row.image_url as string))
  ) {
    problems.push("image_url is not null or an https URL");
  }
  // Each text on its own: "Exit button" and "Emergency light" are two features, not one promise.
  const texts: [string, unknown][] = [
    ["name", row.name],
    ["short_description", row.short_description],
    ...Object.entries(row.key_specs ?? {}).map(([k, v]): [string, unknown] => [
      `key_specs "${k}"`,
      `${k}: ${String(v)}`,
    ]),
    ...(Array.isArray(row.features) ? row.features : []).map((f): [string, unknown] => [
      "features",
      f,
    ]),
  ];
  for (const [field, text] of texts) {
    const promise = safetyProblem(field, String(text ?? ""));
    if (promise) problems.push(promise);
  }
  if (Object.keys(row).some((k) => /price|cost/i.test(k))) problems.push("has a price field");
  for (const k of ["source_url", "image_url"]) {
    const v = row[k];
    if (typeof v !== "string" || !v) continue;
    try {
      const host = new URL(v).hostname.toLowerCase();
      if (clientDomains.some((d) => host === d || host.endsWith(`.${d}`))) {
        problems.push(`${k} is the client's own website`);
      }
    } catch {
      problems.push(`${k} is not a URL`);
    }
  }
  return problems;
}

/**
 * Replace rows with the same id, append new ones; existing order is kept. Rows that only lower
 * the confidence of an existing row are skipped (a re-research never makes data worse).
 */
export function addResearch(
  existing: Research[],
  batch: Research[],
): { rows: Research[]; replaced: number; added: number; kept: number } {
  const rank = { low: 0, medium: 1, high: 2 } as const;
  const rows = [...existing];
  const index = new Map(rows.map((r, i) => [r.id, i]));
  let replaced = 0;
  let added = 0;
  let kept = 0;
  for (const r of batch) {
    const i = index.get(r.id);
    if (i === undefined) {
      index.set(r.id, rows.length);
      rows.push(r);
      added++;
    } else if (rank[r.confidence] >= rank[rows[i]!.confidence]) {
      rows[i] = r;
      replaced++;
    } else kept++;
  }
  return { rows, replaced, added, kept };
}
