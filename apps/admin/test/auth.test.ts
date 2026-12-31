import { describe, expect, it } from "vitest";
import { gate } from "../src/lib/gate.ts";
import { knownError, SIGN_IN_ERRORS } from "../src/lib/messages.ts";
import {
  endRemoteSession,
  loadPermissions,
  medusaOrigin,
  parsePermissions,
  refreshToken,
  signIn,
  type FetchLike,
} from "../src/lib/medusa-auth.ts";
import { loginPath, safeNext } from "../src/lib/paths.ts";
import { clientIp, sameOriginJson } from "../src/lib/request.ts";
import { replaceCookie, requestIsHttps } from "../src/lib/session-cookie.ts";
import { themeFrom } from "../src/lib/theme-value.ts";
import { readClaims, REFRESH_AFTER_SEC, shouldRefresh } from "../src/lib/token.ts";

function token(claims: Record<string, unknown>): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part(claims)}.sig`;
}

function jsonResponse(status: number, body: unknown, setCookie?: string): Response {
  const headers = new Headers({ "content-type": "application/json" });
  if (setCookie) headers.append("set-cookie", setCookie);
  return new Response(JSON.stringify(body), { status, headers });
}

describe("safeNext", () => {
  it("keeps an in-app path and drops off-site targets", () => {
    expect(safeNext("/orders")).toBe("/orders");
    expect(safeNext(null)).toBe("/");
    expect(safeNext("//evil.example")).toBe("/");
    expect(safeNext("https://evil.example")).toBe("/");
    expect(safeNext("/\\evil")).toBe("/");
    expect(loginPath("/orders")).toBe("/login?next=%2Forders");
    expect(loginPath("/login")).toBe("/login");
  });

  it("keeps the query and the hash", () => {
    expect(safeNext("/orders?from=2026-12-01&back=https://a.example#row-3")).toBe(
      "/orders?from=2026-12-01&back=https://a.example#row-3",
    );
  });

  it("drops control characters wherever they stand", () => {
    for (let code = 0; code <= 0x9f; code++) {
      if (code > 0x1f && code < 0x7f) continue;
      const char = String.fromCharCode(code);
      for (const value of [`/${char}/evil.example`, `${char}//evil.example`, `/orders${char}`]) {
        expect(safeNext(value), JSON.stringify(value)).toBe("/");
      }
    }
  });

  it("stays on this site for every spelling, once decoded and when opened again", () => {
    const encoded = [
      "/%09/evil.example",
      "/%0a/evil.example",
      "/%0d%0a/evil.example",
      "%2F%2Fevil.example",
      "%2F%5Cevil.example",
      "%5C%5Cevil.example",
      "/%5C/evil.example",
      "/.//evil.example",
      "/..//evil.example",
      "/orders/..//evil.example",
      "/%2e//evil.example",
      "/%2F/evil.example",
      "/%252F%252Fevil.example",
      "https:%2F%2Fevil.example",
      "https:evil.example",
      "javascript:alert(1)",
      "/@evil.example",
      "//user@evil.example",
      "//[",
    ];
    for (const raw of encoded) {
      for (const value of [raw, decodeURIComponent(raw)]) {
        const opened = new URL(safeNext(value), "https://admin.shop.example");
        expect(opened.origin, value).toBe("https://admin.shop.example");
        expect(safeNext(value).startsWith("//"), value).toBe(false);
      }
    }
  });
});

describe("gate", () => {
  it("sends a page without a session to the login page", () => {
    expect(gate({ pathname: "/", search: "", token: "missing" }).redirect).toBe("/login");
    expect(gate({ pathname: "/login", search: "", token: "missing" }).redirect).toBeNull();
    expect(
      gate({ pathname: "/api/admin/me/permissions", search: "", token: "missing" }).redirect,
    ).toBeNull();
  });

  it("clears a cookie that is not a staff token", () => {
    const decision = gate({ pathname: "/", search: "", token: "bad" });
    expect(decision.clear).toBe(true);
    expect(decision.redirect).toBe("/login");
  });

  it("refreshes a stale token and leaves a fresh one", () => {
    expect(gate({ pathname: "/", search: "", token: "stale" })).toEqual({
      refresh: true,
      clear: false,
      redirect: null,
    });
    expect(gate({ pathname: "/", search: "", token: "ok" }).refresh).toBe(false);
  });

  it("sends a signed-in person away from the login page", () => {
    expect(gate({ pathname: "/login", search: "?next=%2Forders", token: "ok" }).redirect).toBe(
      "/orders",
    );
  });

  it("does not refresh or redirect the sign-in routes", () => {
    expect(gate({ pathname: "/api/session", search: "", token: "stale" })).toEqual({
      refresh: false,
      clear: false,
      redirect: null,
    });
  });
});

describe("token age", () => {
  const now = 1_000_000;

  it("refreshes at the idle floor and near exp", () => {
    expect(shouldRefresh({ iat: now - REFRESH_AFTER_SEC + 1 }, now)).toBe(false);
    expect(shouldRefresh({ iat: now - REFRESH_AFTER_SEC }, now)).toBe(true);
    expect(shouldRefresh({ iat: now, exp: now + 60 }, now)).toBe(true);
    expect(shouldRefresh({ iat: now, exp: now + 61 }, now)).toBe(false);
  });

  it("rejects a token without an issued-at", () => {
    expect(readClaims(token({ sub: "user" }))).toBeNull();
    expect(readClaims("not-a-token")).toBeNull();
  });
});

describe("medusa auth", () => {
  const issued = token({ iat: 10, actor_id: "user_1" });

  it("accepts only an http origin", () => {
    expect(medusaOrigin("http://127.0.0.1:9000/admin")).toBe("http://127.0.0.1:9000");
    expect(medusaOrigin("file:///tmp/x")).toBeNull();
    expect(medusaOrigin("http://user:pass@127.0.0.1:9000")).toBeNull();
  });

  it("maps a wrong password to one sentence and ignores the API text", () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse(401, { message: "User with this email does not exist" });
    return expect(
      signIn(fetchImpl, "http://api.test", "a@b.c", "secret-secret", "203.0.113.5"),
    ).resolves.toEqual({
      ok: false,
      error: "credentials",
    });
  });

  it("returns the token and forwards the caller address", async () => {
    let seen = "";
    const fetchImpl: FetchLike = async (_url, init) => {
      seen = new Headers(init.headers).get("x-forwarded-for") ?? "";
      return jsonResponse(200, { token: issued });
    };
    await expect(
      signIn(fetchImpl, "http://api.test", " a@b.c ", "secret-secret", "203.0.113.5"),
    ).resolves.toEqual({
      ok: true,
      token: issued,
    });
    expect(seen).toBe("203.0.113.5");
  });

  it("treats a 200 without a token as unfinished", async () => {
    const fetchImpl: FetchLike = async () => jsonResponse(200, { location: "mfa" });
    await expect(
      signIn(fetchImpl, "http://api.test", "a@b.c", "secret-secret", undefined),
    ).resolves.toEqual({
      ok: false,
      error: "incomplete",
    });
  });

  it("says too many attempts on the API's rate limit", async () => {
    const fetchImpl: FetchLike = async () => jsonResponse(429, { message: "Too many requests" });
    await expect(
      signIn(fetchImpl, "http://api.test", "a@b.c", "secret-secret", undefined),
    ).resolves.toEqual({ ok: false, error: "rate" });
  });

  it("does not keep the second-step token of an account with two-factor on", async () => {
    const pending = token({ iat: Math.floor(Date.now() / 1000), actor_id: "" });
    const fetchImpl: FetchLike = async () =>
      jsonResponse(200, { mfa_required: true, mfa_challenge: { id: "c1" }, token: pending });
    await expect(
      signIn(fetchImpl, "http://api.test", "a@b.c", "secret-secret", undefined),
    ).resolves.toEqual({ ok: false, error: "incomplete" });
  });

  it("refreshes and ends the shop session through the cookie", async () => {
    const calls: string[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push(`${init.method} ${url}`);
      if (url.endsWith("/auth/token/refresh"))
        return jsonResponse(200, { token: token({ iat: 20 }) });
      if (init.method === "POST") {
        return jsonResponse(200, {}, "connect.sid=abc; Path=/; HttpOnly");
      }
      expect(new Headers(init.headers).get("cookie")).toBe("connect.sid=abc");
      return jsonResponse(200, {});
    };
    await expect(
      refreshToken(fetchImpl, "http://api.test", issued, undefined),
    ).resolves.toMatchObject({
      ok: true,
    });
    await expect(endRemoteSession(fetchImpl, "http://api.test", issued, undefined)).resolves.toBe(
      true,
    );
    expect(calls).toEqual([
      "POST http://api.test/auth/token/refresh",
      "POST http://api.test/auth/session",
      "DELETE http://api.test/auth/session",
    ]);
  });

  it("marks every call as https, the way the staff member reached this app", async () => {
    const seen: (string | null)[] = [];
    // As the API in production: its session cookie is set only on a request marked https.
    const fetchImpl: FetchLike = async (url, init) => {
      const proto = new Headers(init.headers).get("x-forwarded-proto");
      seen.push(proto);
      const opens = init.method === "POST" && url.endsWith("/auth/session") && proto === "https";
      return jsonResponse(200, { token: issued }, opens ? "connect.sid=abc; Secure" : undefined);
    };
    await signIn(fetchImpl, "http://api.test", "a@b.c", issued, undefined);
    await refreshToken(fetchImpl, "http://api.test", issued, undefined);
    await loadPermissions(fetchImpl, "http://api.test", issued, undefined);
    await expect(endRemoteSession(fetchImpl, "http://api.test", issued, undefined)).resolves.toBe(
      true,
    );
    expect(seen).toEqual(["https", "https", "https", "https", "https"]);
  });

  it("says so when the shop API did not end the session", async () => {
    const noCookie: FetchLike = async () => jsonResponse(200, {});
    await expect(endRemoteSession(noCookie, "http://api.test", issued, undefined)).resolves.toBe(
      false,
    );
    const refused: FetchLike = async (_url, init) =>
      init.method === "POST" ? jsonResponse(200, {}, "connect.sid=abc") : jsonResponse(500, {});
    await expect(endRemoteSession(refused, "http://api.test", issued, undefined)).resolves.toBe(
      false,
    );
  });

  it("still finishes local sign-out when the shop session cannot be opened", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error("down");
    };
    await expect(endRemoteSession(fetchImpl, "http://api.test", issued, undefined)).resolves.toBe(
      false,
    );
  });

  it("reads the permission payload and refuses a shaped-wrong one", async () => {
    const body = { role: "sales", permissions: ["orders.view"], hidden_menu: ["/settings/users"] };
    const fetchImpl: FetchLike = async () => jsonResponse(200, body);
    await expect(loadPermissions(fetchImpl, "http://api.test", issued, undefined)).resolves.toEqual(
      {
        ok: true,
        permissions: body,
      },
    );
    expect(parsePermissions({ role: "sales", permissions: [1], hidden_menu: [] })).toBeNull();
    const denied: FetchLike = async () => jsonResponse(401, { message: "unauthorized" });
    await expect(loadPermissions(denied, "http://api.test", issued, undefined)).resolves.toEqual({
      ok: false,
      gone: true,
    });
  });
});

describe("the request from the browser", () => {
  const h = (init: Record<string, string>) => new Headers(init);

  it("takes Cloudflare's address first, then the last forwarded one", () => {
    expect(
      clientIp(h({ "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1" })),
    ).toBe("203.0.113.7");
    expect(clientIp(h({ "x-forwarded-for": "198.51.100.1, 2001:db8::5" }))).toBe("2001:db8::5");
    expect(clientIp(h({ "cf-connecting-ip": "nonsense", "x-forwarded-for": "10.0.0.9" }))).toBe(
      "10.0.0.9",
    );
    expect(clientIp(h({ "x-forwarded-for": "10.0.0.9, unknown" }))).toBeUndefined();
    expect(clientIp(h({}))).toBeUndefined();
  });

  it("accepts a change only as JSON from the same origin", () => {
    const json = { "content-type": "application/json; charset=utf-8" };
    expect(sameOriginJson(h({ ...json, "sec-fetch-site": "same-origin" }))).toBe(true);
    for (const site of ["same-site", "cross-site", "none"]) {
      expect(sameOriginJson(h({ ...json, "sec-fetch-site": site }))).toBe(false);
    }
    expect(sameOriginJson(h(json))).toBe(false);
    for (const type of ["text/plain; application/json", "application/x-www-form-urlencoded"]) {
      expect(sameOriginJson(h({ "content-type": type, "sec-fetch-site": "same-origin" }))).toBe(
        false,
      );
    }
  });
});

describe("cookie and theme", () => {
  it("replaces only the session pair", () => {
    expect(replaceCookie("a=1; tn_admin=old", "tn_admin", "new")).toBe("a=1; tn_admin=new");
    expect(replaceCookie("tn_admin=old", "tn_admin", null)).toBe("");
  });

  it("treats the forwarded protocol as the browser's", () => {
    expect(requestIsHttps({ protocol: "http:", forwardedProto: "https" })).toBe(true);
    expect(requestIsHttps({ protocol: "http:", forwardedProto: null })).toBe(false);
  });

  it("drops a palette id that is not a token name and a style close tag", () => {
    expect(themeFrom("shop", "dark", "a{}</style><script>").appearance).toBe("dark");
    expect(themeFrom("shop", "dark", "a{}</style><script>").css).not.toContain("</style");
    expect(themeFrom("Not A Theme", "light", "").palette).toBe("");
  });

  it("never shows an unknown error sentence", () => {
    expect(knownError("User with this email does not exist")).toBe(SIGN_IN_ERRORS.unavailable);
    expect(knownError(SIGN_IN_ERRORS.credentials)).toBe(SIGN_IN_ERRORS.credentials);
  });
});
