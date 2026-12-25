// Error tracking (issue 30). Sends unexpected server errors to a Sentry-compatible service
// (Sentry's free tier or GlitchTip) when SENTRY_DSN is set, and does nothing when it is not.
//
// No SDK on purpose: the event is built here from an allow-list (error type, scrubbed message,
// stack frames, release, environment and the tags the caller passes). Request bodies, headers,
// cookies, query strings, users, IP addresses and log lines are never read, so they cannot leak.
//
// The same file lives in apps/storefront/src/lib and apps/backend/src/lib (the backend is
// CommonJS, the storefront ESM); a backend unit test fails if the two copies drift.

const EMAIL = /[^\s@"'<>()]+@[^\s@"'<>()]+\.[a-z]{2,}/gi;
// Anything phone-like: 7 or more digits (Latin or Bangla), with spaces, dashes, dots or brackets.
// A date, with or without its time, is matched first and stays readable.
const NUMBER =
  /(?<!\d)(20\d\d-[01]\d-[0-3]\d(?:[ T][0-2]\d:[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)?(?!\d))|\+?[\d০-৯](?:[\s().-]?[\d০-৯]){6,}/g;
// The search is slow on odd long texts. A little over MAX_LINE in the backend's database-error.ts.
const MAX_REDACT = 5_100;
const MAX_TEXT = 300;
const MAX_FRAMES = 50;
const MAX_CAUSES = 3;
// An error storm must not use up the free monthly quota: at most this many events a minute.
const MAX_PER_MINUTE = 30;

/** The text without emails and phone-like numbers, at most MAX_REDACT characters of it. */
export const redact = (text: string) =>
  text
    .slice(0, MAX_REDACT)
    .replace(EMAIL, "[email]")
    .replace(NUMBER, (_all, date?: string) => date ?? "[number]");

/** Removes emails and phone-like numbers and cuts the text short. Addresses have no pattern:
 * they stay out because nothing but the error's own message is ever sent. */
export function scrub(text: string): string {
  return redact(text.slice(0, 10 * MAX_TEXT)).slice(0, MAX_TEXT);
}

/** `https://<key>@<host>/<project>` → where to post, or null when the DSN is not usable. */
export function parseDsn(dsn: string | undefined): { endpoint: string; key: string } | null {
  try {
    const url = new URL(dsn ?? "");
    const path = url.pathname.split("/").filter(Boolean);
    const project = path.pop();
    if (!url.username || !project) return null;
    const prefix = path.length ? `/${path.join("/")}` : "";
    return {
      endpoint: `${url.protocol}//${url.host}${prefix}/api/${project}/envelope/`,
      key: url.username,
    };
  } catch {
    return null;
  }
}

/** V8 stack lines → Sentry frames (oldest call first). */
function frames(stack: string | undefined) {
  const out = [];
  for (const line of (stack ?? "").split("\n")) {
    const m = /^\s*at (?:async )?(?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    if (!m) continue;
    const filename = m[2] ?? "";
    out.push({
      function: m[1] ?? "?",
      filename,
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !filename.includes("node_modules") && !filename.startsWith("node:"),
    });
  }
  return out.slice(0, MAX_FRAMES).reverse();
}

export interface EventContext {
  environment?: string;
  release?: string;
}

/** The whole event. Nothing outside this object is sent. */
export function buildEvent(
  error: unknown,
  tags: Record<string, string | undefined> = {},
  context: EventContext = {},
) {
  const values = [];
  let current: unknown = error;
  for (let i = 0; i < MAX_CAUSES && current != null; i++) {
    const err = current instanceof Error ? current : new Error(String(current));
    values.push({
      type: err.name,
      value: scrub(err.message),
      stacktrace: { frames: frames(err.stack) },
    });
    current = err.cause;
  }
  return {
    event_id: crypto.randomUUID().replace(/-/g, ""),
    timestamp: Date.now() / 1000,
    platform: "node",
    level: "error",
    environment: context.environment,
    release: context.release,
    tags: Object.fromEntries(
      Object.entries(tags).flatMap(([k, v]) => (v ? [[k, scrub(v)]] : [])),
    ) as Record<string, string>,
    // Sentry reads the root cause first.
    exception: { values: values.reverse() },
  };
}

let windowStart = 0;
let sentInWindow = 0;

/**
 * Reports an error. Never throws; resolves to whether the service accepted the event (false when
 * SENTRY_DSN is unset, the minute's limit is reached or the service cannot be reached).
 */
export async function reportError(
  error: unknown,
  tags: Record<string, string | undefined> = {},
): Promise<boolean> {
  try {
    const dsn = parseDsn(process.env.SENTRY_DSN);
    if (!dsn) return false;
    const now = Date.now();
    if (now - windowStart >= 60_000) {
      windowStart = now;
      sentInWindow = 0;
    }
    if (++sentInWindow > MAX_PER_MINUTE) return false;

    const event = buildEvent(
      error,
      { client: process.env.CLIENT, ...tags },
      { environment: process.env.SENTRY_ENVIRONMENT, release: process.env.SENTRY_RELEASE },
    );
    const envelope = [
      JSON.stringify({ event_id: event.event_id, sent_at: new Date(now).toISOString() }),
      JSON.stringify({ type: "event" }),
      JSON.stringify(event),
    ].join("\n");
    const res = await fetch(dsn.endpoint, {
      method: "POST",
      cache: "no-store",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${dsn.key}, sentry_client=technova/1`,
      },
      body: envelope,
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
