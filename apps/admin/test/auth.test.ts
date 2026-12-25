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
});

describe("gate", () => {
  it("sends a page without a session to the login page", () => {
    expect(gate({ pathname: "/", search: "", token: "missing" }).redirect).toBe("/login");
    expect(gate({ pathname: "/login", search: "", token: "missing" }).redirect).toBeNull();
    expect(gate({ pathname: "/api/me", search: "", token: "missing" }).redirect).toBeNull();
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
    await endRemoteSession(fetchImpl, "http://api.test", issued, undefined);
    expect(calls).toEqual([
      "POST http://api.test/auth/token/refresh",
      "POST http://api.test/auth/session",
      "DELETE http://api.test/auth/session",
    ]);
  });

  it("still finishes local sign-out when the shop session cannot be opened", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error("down");
    };
    await expect(
      endRemoteSession(fetchImpl, "http://api.test", issued, undefined),
    ).resolves.toBeUndefined();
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
