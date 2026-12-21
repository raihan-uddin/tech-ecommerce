/**
 * Search Console and Bing hand out a whole meta tag; the setting keeps only its `content` value
 * (issue 526). Staff may paste either: the tag's content is taken, else the trimmed text.
 */
export function tokenFromPaste(input: string): string {
  const text = input.trim();
  const content = /content\s*=\s*["']([^"']*)["']/i.exec(text);
  return (content ? content[1]! : text).trim();
}

export type ReportState = "never" | "unfinished" | "done";

/** Tells a report that never ran apart from one that failed or did not finish (issue 1492). */
export function reportState(data?: {
  last_outcome: "success" | "incomplete" | "failed" | "never";
  complete: boolean;
}): ReportState {
  if (!data || data.last_outcome === "never") return "never";
  if (data.last_outcome === "incomplete" || data.last_outcome === "failed" || !data.complete) {
    return "unfinished";
  }
  return "done";
}
