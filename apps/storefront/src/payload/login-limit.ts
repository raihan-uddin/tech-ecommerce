import { isIPv4, isIPv6 } from "node:net";
import { getRequestLanguage, parseCookies, type SanitizedConfig } from "payload";
import { bilingual, say } from "../lib/cms/admin-text.ts";

// Limits on the CMS's sign-in routes, before Payload sees them (owner decision 19 Dec 2026: admin.
// may run without Cloudflare Access; security review of #1474). Every attempt counts, whatever the
// answer:
// - sign-in, POST /cms/api/users/login: 5 a minute and 20 an hour per address;
// - "Forgot password", POST /cms/api/users/forgot-password: 10 per address and 3 per email in
//   15 minutes, so nobody can flood staff with reset emails.
// On top of Payload's own lock per account (collections/users.ts: 5 failed attempts, 15 minutes).
// In this process's memory: the CMS runs as one container (storefront-cms), so that is enough.
// The address is X-Real-IP, which Caddy sets from Cloudflare's CF-Connecting-IP and never takes
// from the client (infra/caddy/Caddyfile "upstream"); an IPv6 client counts by its /64.

type Window = { ms: number; max: number };
type Rule = { perIp: Window[]; perEmail?: Window };

const MINUTE = 60_000;
const RULES: Record<string, Rule> = {
  "users/login": {
    perIp: [
      { ms: MINUTE, max: 5 },
      { ms: 60 * MINUTE, max: 20 },
    ],
  },
  "users/forgot-password": {
    perIp: [{ ms: 15 * MINUTE, max: 10 }],
    perEmail: { ms: 15 * MINUTE, max: 3 },
  },
};

/** Upper bound on counters. When it is reached and nothing has expired, new keys are refused
 * (never a live counter dropped: that would hand an attacker a fresh budget). */
export const MAX_KEYS = 10_000;
/** Seconds to wait when the counters are full. */
const FULL_WAIT = 60;

const counters = new Map<string, { n: number; resetAt: number }>();

/**
 * The route Payload acts on, from the decoded `[...slug]` segments: percent-escapes decoded,
 * empty segments (double or trailing slashes) dropped, lower case. So `users/%6Cogin`,
 * `users//login` and `users/login/` all count as the sign-in.
 */
export function cmsRoute(slug: readonly string[]): string {
  return slug
    .flatMap((segment) => {
      let s = segment;
      for (let i = 0; i < 3 && /%[0-9a-f]{2}/i.test(s); i++) {
        try {
          s = decodeURIComponent(s);
        } catch {
          break;
        }
      }
      return s.split("/");
    })
    .filter(Boolean)
    .join("/")
    .toLowerCase();
}

/** IPv4 as is (also when IPv4-mapped), IPv6 by its /64 ("-" when missing: one shared bucket). */
export function clientIp(headers: Pick<Headers, "get">): string {
  const ip = headers.get("x-real-ip")?.trim() ?? "";
  if (!ip) return "-";
  const v4 = ip.replace(/^::ffff:/i, "");
  if (isIPv4(v4)) return v4;
  if (!isIPv6(ip)) return ip;
  const [head, tail] = ip.toLowerCase().split("%")[0]!.split("::") as [string, string?];
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups =
    tail === undefined ? h : [...h, ...Array<string>(8 - h.length - t.length).fill("0"), ...t];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ""))
    .join(":")}::/64`;
}

function prune(now: number) {
  for (const [k, v] of counters) if (v.resetAt <= now) counters.delete(k);
}

/** Counts one hit on `key`; returns 0, or the seconds to wait. */
function hit(key: string, w: Window, now: number): number {
  let entry = counters.get(key);
  if (!entry || entry.resetAt <= now) {
    if (!entry && counters.size >= MAX_KEYS) {
      prune(now);
      if (counters.size >= MAX_KEYS) return FULL_WAIT;
    }
    entry = { n: 0, resetAt: now + w.ms };
    counters.set(key, entry);
  }
  entry.n++;
  return entry.n > w.max ? Math.ceil((entry.resetAt - now) / 1000) : 0;
}

/** Counts one attempt on `route` from `ip` (and `email`). Returns 0, or the seconds to wait. */
export function attempt(route: string, ip: string, email?: string, now = Date.now()): number {
  const rule = RULES[route];
  if (!rule) return 0;
  let wait = 0;
  rule.perIp.forEach((w, i) => {
    wait = Math.max(wait, hit(`${route}:ip${i}:${ip}`, w, now));
  });
  if (rule.perEmail && email) {
    wait = Math.max(wait, hit(`${route}:email:${email}`, rule.perEmail, now));
  }
  return wait;
}

async function bodyEmail(request: Request): Promise<string | undefined> {
  try {
    const body = (await request.clone().json()) as { email?: unknown };
    return typeof body.email === "string"
      ? body.email.trim().toLowerCase() || undefined
      : undefined;
  } catch {
    return undefined;
  }
}

/** The language Payload would answer in: the admin's own choice (cookie), else the browser's. */
const adminLanguage = (headers: Headers) =>
  getRequestLanguage({
    config: {
      cookiePrefix: "cms",
      i18n: { supportedLanguages: { en: {}, "bn-BD": {} }, fallbackLanguage: "en" },
    } as unknown as SanitizedConfig,
    cookies: parseCookies(headers),
    headers,
  });

/** 429 for a CMS sign-in request over its limit, or null to let it through. */
export async function limitCmsAuth(
  request: Request,
  slug: readonly string[],
): Promise<Response | null> {
  if (request.method !== "POST") return null;
  const route = cmsRoute(slug);
  const rule = RULES[route];
  if (!rule) return null;
  const email = rule.perEmail ? await bodyEmail(request) : undefined;
  const wait = attempt(route, clientIp(request.headers), email);
  if (!wait) return null;
  return Response.json(
    {
      errors: [
        {
          message: say(
            { i18n: { language: adminLanguage(request.headers) } },
            bilingual(
              "Too many attempts. Try again later.",
              "অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।",
            ),
          ),
        },
      ],
    },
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
