// The CSV reader is shared with the admin stock count upload (#318).
export { parseCsv } from "@technova/clients/stock-count";

/** Tab-separated file with a header row (no quoting, as the ERP export writes it). */
export function parseTsv(text: string): Record<string, string>[] {
  const [header, ...body] = text.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!header) return [];
  const cols = header.split("\t");
  return body.map((l) => {
    const cells = l.split("\t");
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ""]));
  });
}
