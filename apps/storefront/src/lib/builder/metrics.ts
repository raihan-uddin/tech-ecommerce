// The Package Builder's anonymous counter (issue 569, owner decision 23 Dec 2026): what the
// builder page may report to the shop. A builder and an event from a fixed list, nothing else: no
// id, no answers, no price. The backend keeps one count per day (apps/backend
// src/lib/builder/insights.ts has the same list).

export const METRIC_EVENTS = {
  cctv: ["start", "step_2", "step_3", "step_4", "step_5", "step_6", "step_7", "quote_pdf"],
  quick_quote: ["start", "complete"],
} as const;

export type MetricKind = keyof typeof METRIC_EVENTS;

export interface BuilderMetric {
  kind: MetricKind;
  event: string;
}

/** The body to send on, or null when it is not on the list (unknown fields are dropped). */
export function builderMetric(kind: unknown, event: unknown): BuilderMetric | null {
  if (kind !== "cctv" && kind !== "quick_quote") return null;
  return typeof event === "string" && (METRIC_EVENTS[kind] as readonly string[]).includes(event)
    ? { kind, event }
    : null;
}
