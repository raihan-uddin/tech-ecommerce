// Per-IP limit on the CMS sign-in, POST /cms/api/users/login (owner decision 19 Dec 2026: admin.
// may run without Cloudflare Access, ADMIN_ACCESS=off). Every attempt counts, whatever the answer:
// 5 a minute and 20 an hour per address. On top of Payload's own lock per account
// (collections/users.ts: 5 failed attempts lock it for 15 minutes).
// In this process's memory: the CMS runs as one container (storefront-cms), so that is enough.
// The address is X-Real-IP, which Caddy sets from Cloudflare's CF-Connecting-IP and never takes
// from the client (infra/caddy/Caddyfile "upstream").

export const LOGIN_PATH = "/cms/api/users/login";

const WINDOWS = [
  { name: "minute", ms: 60_000, max: 5 },
  { name: "hour", ms: 3_600_000, max: 20 },
] as const;

/** Upper bound on counters, so a flood of new addresses cannot grow the map forever. */
export const MAX_KEYS = 10_000;

const counters = new Map<string, { n: number; resetAt: number }>();

function prune(now: number) {
  for (const [k, v] of counters) if (v.resetAt <= now) counters.delete(k);
  if (counters.size >= MAX_KEYS) {
    let drop = Math.ceil(counters.size / 2);
    for (const k of counters.keys()) {
      if (drop-- <= 0) break;
      counters.delete(k);
    }
  }
}

/**
 * Counts one sign-in attempt from `ip`. Returns 0 when it may go on, or the seconds to wait.
 */
export function loginAttempt(ip: string, now = Date.now()): number {
  let wait = 0;
  for (const w of WINDOWS) {
    const key = `${w.name}:${ip}`;
    let entry = counters.get(key);
    if (!entry || entry.resetAt <= now) {
      if (counters.size >= MAX_KEYS) prune(now);
      entry = { n: 0, resetAt: now + w.ms };
      counters.set(key, entry);
    }
    entry.n++;
    if (entry.n > w.max) wait = Math.max(wait, Math.ceil((entry.resetAt - now) / 1000));
  }
  return wait;
}

/** The client address Caddy passed on ("-" when missing: then all such requests share one). */
export function clientIp(headers: Pick<Headers, "get">): string {
  return headers.get("x-real-ip")?.trim() || "-";
}

/** 429 for a sign-in over the limit, or null to let it through. */
export function limitCmsLogin(request: Request): Response | null {
  if (request.method !== "POST" || new URL(request.url).pathname !== LOGIN_PATH) return null;
  const wait = loginAttempt(clientIp(request.headers));
  if (!wait) return null;
  return Response.json(
    { errors: [{ message: "Too many sign-in attempts. Try again later." }] },
    { status: 429, headers: { "retry-after": String(wait), "cache-control": "no-store" } },
  );
}

/** Test helper: how many counters are held. */
export function loginCounterCount() {
  return counters.size;
}

/** Test helper. */
export function resetLoginLimits() {
  counters.clear();
}
