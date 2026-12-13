import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { isPrivateIp } from "./rate-limit";

/**
 * Cloudflare Turnstile (issue 34): a bot check on the public forms that send or create something
 * (contact, demand forms, guest order lookup, sign-up, reset link, reviews and questions). The
 * storefront's server actions pass the widget's token in the `x-turnstile-token` header.
 *
 * Off while TURNSTILE_SECRET_KEY is empty. Fails closed when Cloudflare says the token is bad or
 * there is none; fails OPEN (with a warning) when Cloudflare cannot be asked or reports its own
 * or our configuration error, so an outage never stops customers.
 */
export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const TURNSTILE_HEADER = "x-turnstile-token";
const TIMEOUT_MS = 3000;
/** Cloudflare's tokens are at most 2048 characters. */
const MAX_TOKEN = 2048;
/** Not the visitor's fault: Cloudflare's side or a wrong secret. */
const NOT_VISITOR = new Set(["internal-error", "missing-input-secret", "invalid-input-secret"]);

export type TurnstileResult = "ok" | "invalid" | "error";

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
    const body = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    const codes = body["error-codes"] ?? [];
    if (body.success === true) return { result: "ok", codes };
    return { result: codes.some((c) => NOT_VISITOR.has(c)) ? "error" : "invalid", codes };
  } catch (err) {
    return { result: "error", codes: [(err as Error).name || "fetch-failed"] };
  }
}

/**
 * Tokens are single use, but one form may make two calls (Request a product + "also notify
 * me"): a token Cloudflare accepted may be used once more within its 5-minute life, in this
 * process.
 */
const REUSE_MS = 300_000;
const reusable = new Map<string, number>();

function takeReuse(token: string, now: number): boolean {
  const until = reusable.get(token);
  reusable.delete(token);
  return until !== undefined && until > now;
}

function allowReuse(token: string, now: number) {
  if (reusable.size >= 10_000) {
    for (const [k, until] of reusable) if (until <= now) reusable.delete(k);
    if (reusable.size >= 10_000) reusable.clear();
  }
  reusable.set(token, now + REUSE_MS);
}

type Logger = { warn: (msg: string) => void };

function logger(req: MedusaRequest): Logger {
  try {
    return req.scope.resolve("logger") as Logger;
  } catch {
    return console;
  }
}

/** Middleware for the protected routes: 403 `turnstile_failed` unless the token checks out. */
export function turnstileGuard(fetchFn: typeof fetch = fetch) {
  return async (req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) => {
    const secret = process.env.TURNSTILE_SECRET_KEY;
    if (!secret) return next();
    const refuse = () =>
      res.status(403).json({ type: "turnstile_failed", message: "Turnstile check failed." });

    const raw = req.headers[TURNSTILE_HEADER];
    const token = typeof raw === "string" ? raw.trim() : "";
    if (!token || token.length > MAX_TOKEN) return refuse();

    const now = Date.now();
    if (takeReuse(token, now)) return next();

    const { result, codes } = await verifyTurnstile(secret, token, req.ip, fetchFn);
    if (result === "invalid") return refuse();
    if (result === "error") {
      logger(req).warn(`Turnstile check skipped (${codes.join(", ")}): request let through`);
      return next();
    }
    allowReuse(token, now);
    return next();
  };
}
