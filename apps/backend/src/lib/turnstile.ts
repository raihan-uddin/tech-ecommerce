import { createHash } from "node:crypto";
import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { logger } from "@medusajs/framework/logger";
import { isPrivateIp } from "./rate-limit";

/**
 * Cloudflare Turnstile (issue 34): a bot check on the public forms that send or create something
 * (contact, demand forms, guest order lookup, sign-up, reset link, reviews and questions). The
 * storefront's server actions pass the widget's token in the `x-turnstile-token` header.
 *
 * Off while TURNSTILE_SECRET_KEY is empty. Fails closed when there is no token, Cloudflare says
 * it is bad, or it was solved on another host than the shop's (STOREFRONT_URL). Fails OPEN when
 * Cloudflare cannot be asked or reports its own error (warning), or rejects our secret (error,
 * at most once a minute, so error tracking sees it), so an outage never stops customers.
 */
export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_HEADER = "x-turnstile-token";
const TIMEOUT_MS = 3000;
/** Cloudflare's tokens are at most 2048 characters. */
const MAX_TOKEN = 2048;
const SECRET_ERRORS = new Set(["missing-input-secret", "invalid-input-secret"]);

export type TurnstileResult = "ok" | "invalid" | "error" | "secret";

/** The shop's host (from STOREFRONT_URL = https://<DOMAIN>), or null when unknown. */
function shopHost(): string | null {
  try {
    return new URL(process.env.STOREFRONT_URL ?? "").hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Solved on the shop's host or its www. host (Cloudflare's test keys answer example.com). */
function rightHost(hostname: unknown): boolean {
  const shop = shopHost();
  if (!shop) return true;
  if (typeof hostname !== "string") return false;
  const h = hostname.toLowerCase();
  return h === shop || h === `www.${shop.replace(/^www\./, "")}` || `www.${h}` === shop;
}

export async function verifyTurnstile(
  secret: string,
  token: string,
  ip: string | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<{ result: TurnstileResult; codes: string[] }> {
  const form = new URLSearchParams({ secret, response: token });
  // A private address is the storefront server's own, not the shopper's: not sent.
  if (ip && !isPrivateIp(ip)) form.set("remoteip", ip);
  try {
    const res = await fetchFn(SITEVERIFY_URL, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { result: "error", codes: [`http-${res.status}`] };
    const body = (await res.json()) as {
      success?: boolean;
      hostname?: string;
      "error-codes"?: string[];
    };
    const codes = body["error-codes"] ?? [];
    if (body.success === true) {
      return rightHost(body.hostname)
        ? { result: "ok", codes }
        : { result: "invalid", codes: ["wrong-hostname"] };
    }
    if (codes.some((c) => SECRET_ERRORS.has(c))) return { result: "secret", codes };
    return { result: codes.includes("internal-error") ? "error" : "invalid", codes };
  } catch (err) {
    return { result: "error", codes: [(err as Error).name || "fetch-failed"] };
  }
}

/**
 * Tokens are single use, but Request a product + "also notify me" is two calls with one token:
 * a token accepted on the route that grants reuse may be used once more, within its 5-minute
 * life, on a route that accepts it. Keyed by the token's hash. In-memory: this assumes a single
 * medusa-server instance (one per installation, infra/compose.prod.yaml).
 */
const REUSE_MS = 300_000;
const REUSE_MAX = 2_000;
const reusable = new Map<string, number>();
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

function takeReuse(key: string, now: number): boolean {
  const until = reusable.get(key);
  reusable.delete(key);
  return until !== undefined && until > now;
}

function grantReuse(key: string, now: number) {
  if (reusable.size >= REUSE_MAX) {
    for (const [k, until] of reusable) if (until <= now) reusable.delete(k);
    if (reusable.size >= REUSE_MAX) reusable.clear();
  }
  reusable.set(key, now + REUSE_MS);
}

let secretErrorLoggedAt = 0;

/** Test helper: forget reuse grants and the error-log throttle. */
export function resetTurnstile() {
  reusable.clear();
  secretErrorLoggedAt = 0;
}

export type TurnstileGuardOptions = {
  /** A token accepted here may be used once more on a route with `acceptReuse`. */
  grantReuse?: boolean;
  /** Takes a reuse granted by another route instead of asking Cloudflare. */
  acceptReuse?: boolean;
  fetchFn?: typeof fetch;
};

/** Middleware for the protected routes: 403 `turnstile_failed` unless the token checks out. */
export function turnstileGuard(opts: TurnstileGuardOptions = {}) {
  const fetchFn = opts.fetchFn ?? fetch;
  return async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const secret = process.env.TURNSTILE_SECRET_KEY;
    if (!secret) return next();
    const refuse = () =>
      res.status(403).json({ type: "turnstile_failed", message: "Turnstile check failed." });

    const raw = req.headers[TURNSTILE_HEADER];
    const token = typeof raw === "string" ? raw.trim() : "";
    if (!token || token.length > MAX_TOKEN) return refuse();

    const now = Date.now();
    if (opts.acceptReuse && takeReuse(hash(token), now)) return next();

    const { result, codes } = await verifyTurnstile(secret, token, req.ip, fetchFn);
    if (result === "invalid") return refuse();
    if (result === "secret") {
      if (now - secretErrorLoggedAt >= 60_000) {
        secretErrorLoggedAt = now;
        logger.error(
          `Turnstile secret rejected by Cloudflare (${codes.join(", ")}): check TURNSTILE_SECRET_KEY; forms are NOT bot-checked`,
        );
      }
      return next();
    }
    if (result === "error") {
      logger.warn(`Turnstile check skipped (${codes.join(", ")}): request let through`);
      return next();
    }
    if (opts.grantReuse) grantReuse(hash(token), now);
    return next();
  };
}

/**
 * Logged once at start (issue 34). The backend sees only the secret; the widget needs the
 * site key in the storefront too, and the two go in together.
 */
export function noteTurnstileConfig(
  log: { info: (m: string) => void; warn: (m: string) => void } = logger,
) {
  const secret = !!process.env.TURNSTILE_SECRET_KEY;
  const site = !!process.env.TURNSTILE_SITE_KEY;
  if (secret) {
    log.info(
      "Turnstile on: protected forms need a token; the storefront must have TURNSTILE_SITE_KEY set too",
    );
    if (!shopHost())
      log.warn("Turnstile: STOREFRONT_URL is not set, so the hostname is not checked");
  } else if (site) {
    log.warn("Turnstile: TURNSTILE_SITE_KEY is set but TURNSTILE_SECRET_KEY is not: no check");
  }
}
