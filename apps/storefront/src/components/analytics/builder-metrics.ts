"use client";

// The shop's own builder counter (issue 569): a count per day on our server, for the insights
// panel in admin. It is not analytics about a person: the request carries the builder and the
// event only, nothing is read from or written to the browser (no cookie, no localStorage, no id),
// so it does not wait for analytics consent (docs/privacy-data-map.md section 8).

import { builderMetric, METRIC_EVENTS, type MetricKind } from "../../lib/builder/metrics.ts";

const ENDPOINT = "/api/builder/metrics";

/** What this page load has sent: each event counts once per page load, kept in memory only. */
const sent = new Set<string>();

/** Reports one builder event to the shop, once per page load. Never throws, never waits. */
export function countBuilder<K extends MetricKind>(
  kind: K,
  event: (typeof METRIC_EVENTS)[K][number],
) {
  const body = builderMetric(kind, event);
  if (!body) return;
  const key = `${body.kind}:${body.event}`;
  if (sent.has(key)) return;
  sent.add(key);
  const json = JSON.stringify(body);
  try {
    if (navigator.sendBeacon?.(ENDPOINT, new Blob([json], { type: "application/json" }))) return;
  } catch {
    // Fall through to fetch.
  }
  try {
    void fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: json,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Best effort.
  }
}

/** The step (1-based) the shopper moved to; step 1 is where a build starts, so it is not a key. */
export function countBuilderStep(step: number) {
  const event = `step_${Math.trunc(step)}`;
  if ((METRIC_EVENTS.cctv as readonly string[]).includes(event)) {
    countBuilder("cctv", event as (typeof METRIC_EVENTS.cctv)[number]);
  }
}
