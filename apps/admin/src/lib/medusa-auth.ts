import { readClaims } from "./token.ts";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type SignInFailure = "missing" | "credentials" | "rate" | "incomplete" | "unavailable";
export type SignInResult = { ok: true; token: string } | { ok: false; error: SignInFailure };

export type StaffPermissions = {
  role: string;
  permissions: string[];
  hidden_menu: string[];
};

const TOKEN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

/** Origin only, so a path or query on the env value cannot move the request. */
export function medusaOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** The first address in X-Forwarded-For, when it looks like an IP. */
export function clientAddress(header: string | null): string | undefined {
  const first = header?.split(",")[0]?.trim() ?? "";
  if (first.length === 0 || first.length > 64) return undefined;
  if (!/^[0-9a-fA-F:.]+$/.test(first)) return undefined;
  return first;
}

export async function signIn(
  fetchImpl: FetchLike,
  origin: string,
  email: string,
  password: string,
  ip: string | undefined,
): Promise<SignInResult> {
  const trimmed = email.trim();
  if (!trimmed || !password || trimmed.length > 320 || password.length > 200) {
    return { ok: false, error: "missing" };
  }
  const res = await call(fetchImpl, `${origin}/auth/user/emailpass`, {
    method: "POST",
    headers: jsonHeaders(ip),
    body: JSON.stringify({ email: trimmed, password }),
  });
  if (res.kind === "throw") return { ok: false, error: "unavailable" };
  if (res.status === 429) return { ok: false, error: "rate" };
  if (res.status === 401 || res.status === 400) return { ok: false, error: "credentials" };
  if (res.status < 200 || res.status >= 300) return { ok: false, error: "unavailable" };
  const token = tokenOf(res.body);
  if (!token) return { ok: false, error: "incomplete" };
  return { ok: true, token };
}

export async function refreshToken(
  fetchImpl: FetchLike,
  origin: string,
  token: string,
  ip: string | undefined,
): Promise<{ ok: true; token: string } | { ok: false; gone: boolean }> {
  const res = await call(fetchImpl, `${origin}/auth/token/refresh`, {
    method: "POST",
    headers: jsonHeaders(ip, token),
    body: "{}",
  });
  if (res.kind === "throw") return { ok: false, gone: false };
  if (res.status === 401 || res.status === 403) return { ok: false, gone: true };
  if (res.status < 200 || res.status >= 300) return { ok: false, gone: false };
  const next = tokenOf(res.body);
  if (!next) return { ok: false, gone: false };
  return { ok: true, token: next };
}

/**
 * Bearer sign-out does not end the staff session row. Medusa ends it on DELETE /auth/session
 * when the request carries the cookie session made from this token. A failure still leaves
 * the caller free to drop the local cookie.
 */
export async function endRemoteSession(
  fetchImpl: FetchLike,
  origin: string,
  token: string,
  ip: string | undefined,
): Promise<void> {
  const opened = await call(fetchImpl, `${origin}/auth/session`, {
    method: "POST",
    headers: authHeaders(ip, token),
  });
  if (opened.kind === "throw" || opened.status < 200 || opened.status >= 300) return;
  const cookie = cookiePair(opened.setCookies);
  if (!cookie) return;
  const headers = authHeaders(ip);
  headers.set("cookie", cookie);
  await call(fetchImpl, `${origin}/auth/session`, { method: "DELETE", headers });
}

export function parsePermissions(body: unknown): StaffPermissions | null {
  if (!body || typeof body !== "object") return null;
  const rec = body as Record<string, unknown>;
  if (typeof rec.role !== "string" || rec.role.length === 0 || rec.role.length > 80) return null;
  if (!stringList(rec.permissions)) return null;
  if (!stringList(rec.hidden_menu)) return null;
  return { role: rec.role, permissions: rec.permissions, hidden_menu: rec.hidden_menu };
}

export async function loadPermissions(
  fetchImpl: FetchLike,
  origin: string,
  token: string,
  ip: string | undefined,
): Promise<{ ok: true; permissions: StaffPermissions } | { ok: false; gone: boolean }> {
  const res = await call(fetchImpl, `${origin}/admin/me/permissions`, {
    method: "GET",
    headers: authHeaders(ip, token),
  });
  if (res.kind === "throw") return { ok: false, gone: false };
  if (res.status === 401 || res.status === 403) return { ok: false, gone: true };
  if (res.status < 200 || res.status >= 300) return { ok: false, gone: false };
  const permissions = parsePermissions(res.body);
  if (!permissions) return { ok: false, gone: false };
  return { ok: true, permissions };
}

type Call = { kind: "ok"; status: number; body: unknown; setCookies: string[] } | { kind: "throw" };

async function call(fetchImpl: FetchLike, url: string, init: RequestInit): Promise<Call> {
  try {
    const res = await fetchImpl(url, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(10_000),
    });
    const setCookies =
      typeof res.headers.getSetCookie === "function" ? res.headers.getSetCookie() : [];
    const single = setCookies.length === 0 ? res.headers.get("set-cookie") : null;
    let body: unknown = null;
    const text = await res.text();
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return {
      kind: "ok",
      status: res.status,
      body,
      setCookies: single ? [single] : setCookies,
    };
  } catch {
    return { kind: "throw" };
  }
}

function authHeaders(ip: string | undefined, token?: string): Headers {
  const headers = new Headers({ accept: "application/json" });
  if (ip) headers.set("x-forwarded-for", ip);
  if (token) headers.set("authorization", `Bearer ${token}`);
  return headers;
}

function jsonHeaders(ip: string | undefined, token?: string): Headers {
  const headers = authHeaders(ip, token);
  headers.set("content-type", "application/json");
  return headers;
}

function tokenOf(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const token = (body as { token?: unknown }).token;
  if (typeof token !== "string" || !TOKEN.test(token) || !readClaims(token)) return null;
  return token;
}

function stringList(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 400 &&
    value.every((item) => typeof item === "string" && item.length > 0 && item.length <= 200)
  );
}

function cookiePair(headers: string[]): string | null {
  const pairs: string[] = [];
  for (const header of headers) {
    const pair = header.split(";")[0]?.trim() ?? "";
    if (!pair.includes("=") || /[\r\n]/.test(pair)) continue;
    pairs.push(pair);
  }
  return pairs.length > 0 ? pairs.join("; ") : null;
}
