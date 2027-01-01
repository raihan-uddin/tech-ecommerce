/**
 * Staff bearer tokens are only good for the idle limit, which can be as short as 5 minutes
 * (packages/clients staff_login). Refresh once the token is 4 minutes old, or within a minute
 * of its own exp, whichever comes first.
 */
export const REFRESH_AFTER_SEC = 4 * 60;

export type TokenClaims = { iat: number; exp?: number; actor_id?: string };

export function readClaims(token: string): TokenClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 4096) return null;
  const part = parts[1];
  if (!part || !/^[A-Za-z0-9_-]+$/.test(part)) return null;
  let json: unknown;
  try {
    json = JSON.parse(decodeBase64Url(part));
  } catch {
    return null;
  }
  if (!json || typeof json !== "object") return null;
  const rec = json as Record<string, unknown>;
  if (typeof rec.iat !== "number" || !Number.isFinite(rec.iat)) return null;
  const exp = typeof rec.exp === "number" && Number.isFinite(rec.exp) ? rec.exp : undefined;
  // Whose token it is: for what a page draws only (its own row), never for a right.
  const actor_id = typeof rec.actor_id === "string" ? rec.actor_id : undefined;
  return { iat: rec.iat, exp, ...(actor_id ? { actor_id } : {}) };
}

export function isSessionToken(token: string): boolean {
  return readClaims(token) !== null;
}

export function shouldRefresh(claims: TokenClaims, nowSec: number): boolean {
  if (claims.exp !== undefined && claims.exp - nowSec <= 60) return true;
  return nowSec - claims.iat >= REFRESH_AFTER_SEC;
}

function decodeBase64Url(part: string): string {
  const pad = part.replace(/-/g, "+").replace(/_/g, "/");
  const padded = pad + "=".repeat((4 - (pad.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
