import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Admin-only storefront preview of the saved theme draft (issue 358). Two tokens, each signed
// with its own subkey of COOKIE_SECRET, so one can never stand in for the other:
// - the LINK token (60 seconds) is all the admin hands out, in the start link's query (its CSP
//   allows form posts to itself only). The storefront's start route exchanges it at once
//   (`POST /store/theme/preview/session`) and redirects, so a copied or logged link is dead
//   within a minute;
// - the SESSION token (30 minutes) lives only in the storefront's HttpOnly cookie and is sent
//   back on every page render to read the draft (`GET /store/theme/preview`).
// Customers never have a token, so they always see the live theme. A token grants nothing but
// reading the draft theme, while its staff member may (checked on every use).
//
// Token = base64url(JSON payload) "." base64url(HMAC-SHA256(payload)). There is no hard-coded
// fallback key outside NODE_ENV=test, so an installation without the secret cannot issue or
// accept preview tokens at all.

/** Header the storefront sends a token in (never a URL). */
export const PREVIEW_TOKEN_HEADER = "x-theme-preview-token";
/** How long a preview session (the storefront cookie) lasts. */
export const PREVIEW_TTL_MS = 30 * 60 * 1000;
/** How long the start link works: just long enough to open it. */
export const PREVIEW_LINK_TTL_MS = 60 * 1000;
/** `link`: the start link's token; `session`: the cookie's. Each has its own key. */
export type PreviewPurpose = "link" | "session";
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
 * The HMAC key for `purpose`: HMAC(COOKIE_SECRET, label). Read on every call so a test can change
 * the env; the derivation is one HMAC, cheap enough.
 */
export function previewKey(
  env: NodeJS.ProcessEnv = process.env,
  purpose: PreviewPurpose = "session",
): Buffer {
  const base = env.COOKIE_SECRET || (env.NODE_ENV === "test" ? "test-only-cookie-secret" : "");
  if (!base) throw new PreviewKeyMissingError("COOKIE_SECRET is not set: theme preview is off");
  return createHmac("sha256", base).update(`technova:theme-preview:${purpose}:v1`).digest();
}

const b64 = (buf: Buffer) => buf.toString("base64url");

function sign(body: string, key: Buffer): string {
  return b64(createHmac("sha256", key).update(body).digest());
}

/** A token for `userId`, valid for `ttlMs` from `now` (a session token unless `key` says otherwise). */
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
