/**
 * The logic behind the shared components in components/ui and the ⌘K palette (issue 2360), kept
 * free of React so it is tested in node.
 */

/** Where a query matched a label, as [start, end) ranges for highlighting. */
export type Match = { score: number; ranges: [number, number][] };

/**
 * Fuzzy match: every character of the query appears in the label in order (case and accents
 * ignored, spaces in the query skipped). A run of consecutive characters, a match at a word start
 * and an earlier first match score higher. `null` when it does not match.
 */
export function fuzzyMatch(label: string, query: string): Match | null {
  const q = fold(query).replace(/\s+/g, "");
  if (!q) return { score: 0, ranges: [] };
  const text = fold(label);
  // A plain substring is the best match there is: prefer it over scattered letters.
  const direct = text.indexOf(q);
  if (direct >= 0) {
    const atWord = direct === 0 || /[\s\-_/·(]/.test(text[direct - 1]!);
    return { score: 1000 - direct + (atWord ? 100 : 0), ranges: [[direct, direct + q.length]] };
  }
  const ranges: [number, number][] = [];
  let score = 0;
  let from = 0;
  for (const ch of q) {
    const at = text.indexOf(ch, from);
    if (at < 0) return null;
    const last = ranges[ranges.length - 1];
    if (last && last[1] === at) {
      last[1] = at + 1;
      score += 5;
    } else {
      ranges.push([at, at + 1]);
      if (at === 0 || /[\s\-_/·(]/.test(text[at - 1]!)) score += 3;
    }
    from = at + 1;
  }
  return { score: score - ranges[0]![0] / 10, ranges };
}

/** Lower case without accents. Keeps the length, so ranges index the original label. */
function fold(value: string): string {
  return [...value].map((c) => c.normalize("NFD")[0]!.toLowerCase()).join("");
}

/** The options that match, best first; the original order when the query is empty. */
export function rankBy<T>(items: readonly T[], query: string, labelOf: (item: T) => string) {
  const out: { item: T; match: Match }[] = [];
  for (const item of items) {
    const match = fuzzyMatch(labelOf(item), query);
    if (match) out.push({ item, match });
  }
  if (query.trim()) out.sort((a, b) => b.match.score - a.match.score);
  return out;
}

/** Split a label into plain and matched parts for <mark>. */
export function highlight(label: string, ranges: readonly [number, number][]) {
  const parts: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) parts.push({ text: label.slice(at, start), hit: false });
    parts.push({ text: label.slice(start, end), hit: true });
    at = end;
  }
  if (at < label.length) parts.push({ text: label.slice(at), hit: false });
  return parts;
}

/** The active option after a key in a listbox; `-1` is none. Arrows wrap. */
export function moveActive(index: number, key: string, count: number): number {
  if (count === 0) return -1;
  switch (key) {
    case "ArrowDown":
      return index < 0 || index >= count - 1 ? 0 : index + 1;
    case "ArrowUp":
      return index <= 0 ? count - 1 : index - 1;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return Math.min(index, count - 1);
  }
}

/** ⌘K on a Mac, Ctrl+K elsewhere. */
/** A window event that opens ⌘K from a button elsewhere on the page (Home's "Find a product"). */
export const OPEN_PALETTE_EVENT = "admin:open-palette";

export function isPaletteShortcut(e: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  return e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey;
}

/** Whether a form's values differ from what was loaded. */
export function isDirty(loaded: unknown, current: unknown): boolean {
  return JSON.stringify(loaded) !== JSON.stringify(current);
}

/** The list editor's rows after Enter in row `at`: an empty row below it, which gets focus. */
export function insertRow(items: readonly string[], at: number) {
  const next = [...items];
  next.splice(at + 1, 0, "");
  return { items: next, focus: at + 1 };
}

/** The rows after removing row `at`; focus goes to the row above (or the first). */
export function removeRow(items: readonly string[], at: number) {
  const next = items.filter((_, i) => i !== at);
  return { items: next, focus: next.length === 0 ? -1 : Math.max(0, at - 1) };
}

/** The character counter's tone: over the hard limit is an error, over the soft one a warning. */
export function counterTone(count: number, soft?: number, max?: number) {
  if (max !== undefined && count > max) return "danger" as const;
  if (soft !== undefined && count > soft) return "warning" as const;
  return "normal" as const;
}

/**
 * Recently used values (pages, products, brands, categories), newest first, kept in this browser.
 * A stored value that is not a list of strings is ignored.
 */
export function pushRecent(list: readonly string[], value: string, limit = 5): string[] {
  return [value, ...list.filter((v) => v !== value)].slice(0, limit);
}

export function parseRecent(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}
