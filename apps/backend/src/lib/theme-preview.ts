import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Admin-only storefront preview of the saved theme draft (issue 358). The backend hands a staff
// member a short-lived signed token; the storefront keeps it in an HttpOnly cookie and sends it
// back on every page render to read the draft (`GET /store/theme/preview`). Customers never have
// a token, so they always see the live theme.
//
// Token = base64url(JSON payload) "." base64url(HMAC-SHA256(payload)). The key is a subkey of
// COOKIE_SECRET used for nothing else; there is no hard-coded fallback outside NODE_ENV=test,
// so an installation without the secret cannot issue or accept preview tokens at all.

/**
 * Header the storefront sends the token in on each render. The admin can hand it over only in
 * the start link's query (its CSP allows form posts to itself only); the storefront's start route
 * moves it into the cookie and redirects at once, with `Referrer-Policy: no-referrer`. A token
 * grants nothing but reading the draft theme, for 30 minutes, while its staff member may.
 */
export const PREVIEW_TOKEN_HEADER = "x-theme-preview-token";
/** How long a preview link and its cookie last. */
export const PREVIEW_TTL_MS = 30 * 60 * 1000;
/** Longest token accepted; a real one is about 150 characters. */
export const MAX_TOKEN_LENGTH = 512;

export type PreviewPayload = {
  /** Format version. */
  v: 1;
  /** Staff user id the token was issued to (checked again on every use). */
  u: string;
  /** Expiry, ms since epoch. */
  exp: number;
  /** Random nonce, so two tokens issued in the same millisecond differ. */
  n: string;
};

/** No secret to sign with: preview is switched off on this installation. */
export class PreviewKeyMissingError extends Error {
  override name = "PreviewKeyMissingError";
}

/**
 * The HMAC key: HMAC(COOKIE_SECRET, label). Read on every call so a test can change the env;
 * the derivation is one HMAC, cheap enough.
 */
export function previewKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const base = env.COOKIE_SECRET || (env.NODE_ENV === "test" ? "test-only-cookie-secret" : "");
  if (!base) throw new PreviewKeyMissingError("COOKIE_SECRET is not set: theme preview is off");
  return createHmac("sha256", base).update("technova:theme-preview:v1").digest();
}

const b64 = (buf: Buffer) => buf.toString("base64url");

function sign(body: string, key: Buffer): string {
  return b64(createHmac("sha256", key).update(body).digest());
}

/** A token for `userId`, valid for `ttlMs` from `now`. */
export function signPreviewToken(
  userId: string,
  now = Date.now(),
  ttlMs = PREVIEW_TTL_MS,
  key = previewKey(),
): { token: string; expires_at: string } {
  const payload: PreviewPayload = { v: 1, u: userId, exp: now + ttlMs, n: b64(randomBytes(9)) };
  const body = b64(Buffer.from(JSON.stringify(payload)));
  return { token: `${body}.${sign(body, key)}`, expires_at: new Date(payload.exp).toISOString() };
}

/**
 * The token's payload when the signature is ours and it has not expired, else null. Any
 * malformed input is null, never an exception.
 */
export function verifyPreviewToken(
  token: unknown,
  now = Date.now(),
  key = previewKey(),
): PreviewPayload | null {
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return null;
  const m = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return null;
  const [, body, mac] = m;
  const expected = Buffer.from(sign(body!, key));
  const given = Buffer.from(mac!);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body!, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const p = payload as Partial<PreviewPayload> | null;
  if (
    !p ||
    p.v !== 1 ||
    typeof p.u !== "string" ||
    !p.u ||
    typeof p.exp !== "number" ||
    !Number.isFinite(p.exp) ||
    typeof p.n !== "string"
  ) {
    return null;
  }
  if (p.exp <= now) return null;
  return p as PreviewPayload;
}

/** The storefront address that starts a preview, or null when STOREFRONT_URL is not set. */
export function previewStartUrl(storefront: string | undefined, token: string): string | null {
  if (!storefront) return null;
  try {
    const url = new URL("/api/theme-preview", storefront);
    url.searchParams.set("token", token);
    return url.toString();
  } catch {
    return null;
  }
}
