// Cloudflare Access JWT check at the origin (issue 676). No dependencies: node:crypto only, so
// the file runs as-is in the stock Node image (no build, nothing to install on the host).
//
// A request to admin. or cms. passed Cloudflare Access only if its Cf-Access-Jwt-Assertion is a
// token Access signed for this team (iss) and for one of our Access applications (aud), and it
// has not expired. Anything else is refused: a well-formed but forged, expired or foreign token,
// an unknown key id, another algorithm, or no token at all.

import { createPublicKey, verify as verifySignature } from "node:crypto";

/** Seconds of clock difference tolerated on exp / nbf. */
export const LEEWAY_SECONDS = 60;
/** Access tokens are signed with RS256 only; anything else (incl. "none") is refused. */
const ALG = "RS256";

const B64URL = /^[A-Za-z0-9_-]+$/;

function json(part) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

/**
 * The team's issuer URL from CF_ACCESS_TEAM_DOMAIN: "myteam", "myteam.cloudflareaccess.com" or
 * "https://myteam.cloudflareaccess.com". Null when unset or malformed.
 */
export function issuerFrom(teamDomain) {
  const raw = (teamDomain ?? "")
    .trim()
    .replace(/^https:\/\//, "")
    .replace(/\/+$/, "");
  if (!raw) return null;
  const host = raw.includes(".") ? raw : `${raw}.cloudflareaccess.com`;
  return /^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(host) ? `https://${host.toLowerCase()}` : null;
}

/** The AUD tags from CF_ACCESS_AUD (comma separated); [] when unset. */
export function audiencesFrom(value) {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[A-Za-z0-9]{16,128}$/.test(s));
}

/**
 * Checks one token. `getKey(kid)` returns the public key (KeyObject) for that key id, or null.
 * → {ok: true, claims} or {ok: false, reason} (the reason is for the log, never the token).
 */
export async function verifyAccessJwt(token, { issuer, audiences, getKey, now = Date.now() }) {
  if (!issuer || !audiences?.length) return { ok: false, reason: "not configured" };
  if (typeof token !== "string" || token.length > 8192) return { ok: false, reason: "no token" };
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((p) => B64URL.test(p))) {
    return { ok: false, reason: "malformed" };
  }
  let header;
  let claims;
  try {
    header = json(parts[0]);
    claims = json(parts[1]);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (header?.alg !== ALG) return { ok: false, reason: "algorithm" };
  if (typeof header.kid !== "string" || !header.kid) return { ok: false, reason: "no key id" };

  const key = await getKey(header.kid);
  if (!key) return { ok: false, reason: "unknown key" };
  const signed = Buffer.from(`${parts[0]}.${parts[1]}`);
  if (!verifySignature("RSA-SHA256", signed, key, Buffer.from(parts[2], "base64url"))) {
    return { ok: false, reason: "signature" };
  }

  const seconds = Math.floor(now / 1000);
  if (claims?.iss !== issuer) return { ok: false, reason: "issuer" };
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.some((a) => audiences.includes(a))) return { ok: false, reason: "audience" };
  if (typeof claims.exp !== "number" || claims.exp + LEEWAY_SECONDS < seconds) {
    return { ok: false, reason: "expired" };
  }
  if (typeof claims.nbf === "number" && claims.nbf - LEEWAY_SECONDS > seconds) {
    return { ok: false, reason: "not yet valid" };
  }
  return { ok: true, claims };
}

/**
 * The team's signing keys from `<issuer>/cdn-cgi/access/certs`, cached. Cloudflare rotates them
 * every 6 weeks and publishes the next key ahead, so a kid we do not know triggers one refetch
 * (at most once per `minRefreshMs`). If a refetch fails, the keys already known stay in use for
 * `maxStaleMs`; with no usable key every token is refused (fail closed).
 */
export function createKeyStore({
  issuer,
  fetchFn = fetch,
  ttlMs = 60 * 60 * 1000,
  minRefreshMs = 30 * 1000,
  maxStaleMs = 24 * 60 * 60 * 1000,
  log = () => {},
  clock = () => Date.now(),
}) {
  let keys = new Map();
  let fetchedAt = 0;
  let triedAt = -Infinity;
  let inflight = null;

  async function load() {
    triedAt = clock();
    try {
      const res = await fetchFn(`${issuer}/cdn-cgi/access/certs`, {
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`certs answered ${res.status}`);
      const body = await res.json();
      const next = new Map();
      for (const jwk of body?.keys ?? []) {
        if (jwk?.kty !== "RSA" || typeof jwk.kid !== "string") continue;
        try {
          next.set(jwk.kid, createPublicKey({ key: jwk, format: "jwk" }));
        } catch {
          // A key we cannot read is skipped; the others still work.
        }
      }
      if (!next.size) throw new Error("certs had no usable RSA key");
      keys = next;
      fetchedAt = clock();
    } catch (err) {
      log(`keys: ${err.message}`);
    }
  }

  function refresh() {
    inflight ??= load().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  return async function getKey(kid) {
    const t = clock();
    const stale = t - fetchedAt > ttlMs;
    if ((stale || !keys.has(kid)) && t - triedAt >= minRefreshMs) await refresh();
    if (clock() - fetchedAt > maxStaleMs) return null;
    return keys.get(kid) ?? null;
  };
}
