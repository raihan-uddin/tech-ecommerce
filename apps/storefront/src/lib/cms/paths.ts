import type { GuideType } from "./types.ts";

/**
 * Listing URLs (issue 519). Page numbers live in the path, never in `?page=`, so the
 * route stays cacheable (issue 1274). `/guides/page/1` is not a URL: callers use page 1
 * without the segment, and the paged route redirects it.
 */
export function guidesListPath(type: GuideType | "all", page: number): string {
  const paged = page > 1;
  if (type === "all") return paged ? `/guides/page/${page}` : "/guides";
  return paged ? `/guides/type/${type}/page/${page}` : `/guides/type/${type}`;
}

export function guidePath(slug: string): string {
  return `/guides/${slug}`;
}

export function authorPath(slug: string): string {
  return `/author/${slug}`;
}

const GUIDE_TYPE_SET: ReadonlySet<string> = new Set([
  "buying-guide",
  "comparison",
  "review",
  "how-to",
  "tech-news",
  "deals",
  "methodology",
]);

export function parseGuideType(raw: string): GuideType | null {
  return GUIDE_TYPE_SET.has(raw) ? (raw as GuideType) : null;
}

/** `1`, `2`, … — not `0`, `01` or an empty string, so each page has one URL. */
export function parseGuidePage(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const page = Number(raw);
  return Number.isSafeInteger(page) ? page : null;
}
