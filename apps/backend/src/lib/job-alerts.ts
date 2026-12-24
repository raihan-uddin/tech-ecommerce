// Failed background work (issue 25). An event whose subscribers still fail after the last retry
// is logged once at error level with this marker. The error level sends it to the error tracker
// (instrumentation.ts); the marker is what infra/scripts/log-alerts.sh emails the owner about.
// A failed scheduled job is logged at error level by Medusa itself ("Scheduled job <name> failed
// with error: …"); log-alerts.sh matches that line too.

export const JOB_ALERT = "[jobs] ALERT";

// A record id (order_01…, an id from our own modules). An email address, a phone number with
// "+" or spaces, or free text does not match.
export const RECORD_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const MAX_IDS = 10;

/** The record ids of an event payload (`id`, `ids`). No other field is ever read. */
export function eventIds(data: unknown): string[] {
  if (data == null || typeof data !== "object") return [];
  const { id, ids } = data as { id?: unknown; ids?: unknown };
  return [id, ids]
    .flat()
    .filter((x): x is string => typeof x === "string" && RECORD_ID.test(x))
    .slice(0, MAX_IDS);
}

/** The alert line: names and record ids only, never the payload or the error message. */
export function failedEventLine(failure: {
  event: string;
  subscribers: string[];
  attempts: number;
  data: unknown;
}): string {
  const ids = eventIds(failure.data);
  return (
    `${JOB_ALERT} subscriber failed after ${failure.attempts} attempt(s): event=${failure.event}` +
    ` subscribers=${failure.subscribers.join(",") || "unknown"} ids=${ids.join(",") || "none"}`
  );
}
