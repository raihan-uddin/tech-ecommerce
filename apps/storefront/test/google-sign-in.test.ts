import { beforeEach, describe, expect, it, vi } from "vitest";

// "Continue with Google" (#920) against a stubbed backend: the one-time state must come back to
// the same browser, `next` stays a same-site path, the session cookie is set like a password
// sign-in, and an account without a mobile number is sent to add one.

const incoming = { headers: new Headers(), cookies: new Map<string, string>() };
const setCookies = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => incoming.headers,
  cookies: async () => ({
    has: (name: string) => incoming.cookies.has(name),
    get: (name: string) =>
      incoming.cookies.has(name) ? { name, value: incoming.cookies.get(name) } : undefined,
    set: (name: string, value: string) => setCookies.set(name, value),
    delete: (name: string) => setCookies.set(name, ""),
  }),
}));

type Call = { method: string; url: string; headers: Record<string, string>; body?: unknown };
let calls: Call[] = [];
let answers: Record<string, [number, unknown]> = {};
const STATE = "a".repeat(64);
const GOOGLE = `https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=${STATE}`;

process.env.MEDUSA_BACKEND_URL = "http://backend.test";
process.env.GOOGLE_SIGN_IN = "on";

beforeEach(() => {
  incoming.headers = new Headers({ "x-forwarded-for": "203.0.113.9" });
  incoming.cookies = new Map();
  setCookies.clear();
  calls = [];
  answers = {
    "/auth/customer/google": [200, { location: GOOGLE }],
    "/auth/customer/google/callback": [200, { token: "first" }],
    "/store/customers/google": [200, { customer_id: "cus_1", result: "created", has_phone: false }],
    "/auth/token/refresh": [200, { token: "session" }],
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(url).pathname;
    calls.push({
      method: init.method ?? "GET",
      url: path,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body,
    });
    const [status, body] = answers[path] ?? [404, {}];
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  });
});

const { afterSignIn, finishGoogle, googleState, loginWith, readPending, startGoogle } =
  await import("../src/lib/google-sign-in.ts");

const pending = (next = "/bn/cart") => JSON.stringify({ state: STATE, next });
const callback = (q: Record<string, string>) => new URLSearchParams(q);

describe("googleState", () => {
  it("only Google's own https host, with a hex state", () => {
    expect(googleState(GOOGLE)).toBe(STATE);
    expect(
      googleState(GOOGLE.replace("accounts.google.com", "accounts.google.com.evil.test")),
    ).toBeNull();
    expect(googleState(GOOGLE.replace("https:", "http:"))).toBeNull();
    expect(googleState("https://accounts.google.com/o/oauth2/v2/auth?state=<x>")).toBeNull();
    expect(googleState(undefined)).toBeNull();
  });
});

describe("readPending / where to go", () => {
  it("`next` is always a same-site path", () => {
    expect(readPending(JSON.stringify({ state: "s", next: "//evil.test" }))).toEqual({
      state: "s",
      next: "/",
      mode: "sign-in",
    });
    expect(readPending("not json")).toBeNull();
  });

  it("keeps the shopper's language", () => {
    expect(loginWith("failed", "/bn/cart")).toBe(
      "/bn/account/login?google=failed&next=%2Fbn%2Fcart",
    );
    expect(afterSignIn("/cart", false)).toBe("/account/profile?add=phone&next=%2Fcart");
    expect(afterSignIn("/cart", true)).toBe("/cart");
  });
});

describe("startGoogle", () => {
  it("keeps state and next in an httpOnly cookie and goes to Google", async () => {
    expect(await startGoogle("/bn/cart")).toBe(GOOGLE);
    expect(JSON.parse(setCookies.get("tn_google")!)).toEqual({
      state: STATE,
      next: "/bn/cart",
      mode: "sign-in",
    });
    expect(calls[0]).toMatchObject({ method: "GET", url: "/auth/customer/google" });
    expect(calls[0]!.headers["x-forwarded-for"]).toBe("203.0.113.9");
  });

  it("an address that is not Google's is never followed", async () => {
    answers["/auth/customer/google"] = [200, { location: "https://evil.test/?state=" + STATE }];
    expect(await startGoogle("/")).toBe("/account/login?google=failed&next=%2F");
    expect(setCookies.has("tn_google")).toBe(false);
  });
});

describe("finishGoogle", () => {
  it("signs in: code to the backend, account step, refreshed token as the session", async () => {
    incoming.cookies.set("tn_google", pending("/cart"));
    const to = await finishGoogle(callback({ code: "c", state: STATE }));
    expect(calls.map((c) => c.url)).toEqual([
      "/auth/customer/google/callback",
      "/store/customers/google",
      "/auth/token/refresh",
    ]);
    expect(calls[1]!.headers.authorization).toBe("Bearer first");
    expect(setCookies.get("tn_auth")).toBe("session");
    expect(setCookies.get("tn_google")).toBe("");
    // No mobile number yet: the profile asks for it, then `next`.
    expect(to).toBe("/account/profile?add=phone&next=%2Fcart");
  });

  it("an account with a number goes straight to next", async () => {
    incoming.cookies.set("tn_google", pending("/cart"));
    answers["/store/customers/google"] = [200, { result: "linked", has_phone: true }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe("/cart");
  });

  it.each([
    ["no pending sign-in on this browser", null, { code: "c", state: STATE }],
    ["a state from another browser", pending(), { code: "c", state: "b".repeat(64) }],
    ["no code", pending(), { state: STATE }],
  ])("%s: refused before the backend is asked", async (_, cookie, q) => {
    if (cookie) incoming.cookies.set("tn_google", cookie);
    const to = await finishGoogle(callback(q as Record<string, string>));
    expect(to).toMatch(/\/account\/login\?google=failed/);
    expect(calls).toHaveLength(0);
    expect(setCookies.has("tn_auth")).toBe(false);
  });

  it("cancelled at Google", async () => {
    incoming.cookies.set("tn_google", pending("/cart"));
    expect(await finishGoogle(callback({ error: "access_denied" }))).toBe(
      "/account/login?google=cancelled&next=%2Fcart",
    );
  });

  it("an unverified email: no session", async () => {
    incoming.cookies.set("tn_google", pending("/cart"));
    answers["/store/customers/google"] = [403, { code: "email_not_verified" }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe(
      "/account/login?google=unverified&next=%2Fcart",
    );
    expect(setCookies.has("tn_auth")).toBe(false);
  });

  it("a refused code: no session", async () => {
    incoming.cookies.set("tn_google", pending("/cart"));
    answers["/auth/customer/google/callback"] = [401, {}];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toMatch(/google=failed/);
    expect(setCookies.has("tn_auth")).toBe(false);
  });
});

describe("an email already on an account (issue 920: never linked by email)", () => {
  it("back to sign-in with the 'sign in, then connect from Profile' message, no session", async () => {
    incoming.cookies.set("tn_google", pending("/cart"));
    answers["/store/customers/google"] = [409, { code: "email_in_use" }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe(
      "/account/login?google=in_use&next=%2Fcart",
    );
    expect(setCookies.has("tn_auth")).toBe(false);
  });
});

describe("a request to delete an account without a password (issue 223)", () => {
  const PATH = "/store/customers/me/deletion-request";
  const at = (outcome: string) => `/bn/account/profile?deletion=${outcome}#delete-account`;
  const deleting = JSON.stringify({ state: STATE, next: "/bn/account/profile", mode: "delete" });
  beforeEach(() => {
    incoming.cookies.set("tn_auth", "session-token");
    incoming.cookies.set("tn_google", deleting);
  });

  it("start needs a signed-in customer and keeps the mode", async () => {
    expect(await startGoogle("/bn/account/profile", "delete")).toBe(GOOGLE);
    expect(JSON.parse(setCookies.get("tn_google")!)).toEqual(JSON.parse(deleting));
    incoming.cookies.delete("tn_auth");
    expect(await startGoogle("/bn/account/profile", "delete")).toMatch(/login\?google=failed/);
  });

  it("finish sends Google's answer with the customer's session; no new session", async () => {
    answers[PATH] = [201, { deletion_request: { created_at: "2026-12-24T10:00:00Z" } }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe(at("sent"));
    expect(calls.map((c) => c.url)).toEqual([PATH]);
    expect(calls[0]!.headers.authorization).toBe("Bearer session-token");
    expect(JSON.parse(String(calls[0]!.body))).toEqual({
      google: { code: "c", state: STATE },
      locale: "bn",
    });
    expect(setCookies.has("tn_auth")).toBe(false);
  });

  it.each([
    [403, "wrong_google", at("wrong_google")],
    [401, "not_google", at("failed")],
    [429, undefined, at("rate")],
    [500, undefined, at("failed")],
    [401, undefined, "/bn/account/login?google=failed&next=%2Fbn%2Faccount%2Fprofile"],
  ])("a refusal %s %s goes back with the reason", async (status, code, to) => {
    answers[PATH] = [status, { code }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe(to);
  });

  it("cancelled at Google, or another browser's state: nothing is sent", async () => {
    expect(await finishGoogle(callback({ error: "access_denied" }))).toBe(at("cancelled"));
    expect(await finishGoogle(callback({ code: "c", state: "b".repeat(64) }))).toMatch(
      /login\?google=failed/,
    );
    expect(calls).toHaveLength(0);
  });
});

describe("Connect Google from Profile", () => {
  const GRANT = "grant-body.grant-sig";
  const connecting = (next = "/account/profile", grant: string | undefined = GRANT) =>
    JSON.stringify({ state: STATE, next, mode: "connect", ...(grant ? { grant } : {}) });

  it("needs a signed-in customer", async () => {
    expect(await startGoogle("/account/profile", "connect")).toBe(
      "/account/login?google=failed&next=%2Faccount%2Fprofile",
    );
    expect(calls).toHaveLength(0);
  });

  it("start keeps the connect mode and the password step's grant", async () => {
    incoming.cookies.set("tn_auth", "session-token");
    expect(await startGoogle("/account/profile", "connect", GRANT)).toBe(GOOGLE);
    expect(JSON.parse(setCookies.get("tn_google")!)).toMatchObject({
      mode: "connect",
      grant: GRANT,
    });
  });

  it("without the password step there is no trip to Google (issue 1557)", async () => {
    incoming.cookies.set("tn_auth", "session-token");
    expect(await startGoogle("/account/profile", "connect")).toBe("/account/profile?google=reauth");
    expect(calls).toHaveLength(0);
    // A pending connect without a grant (an older cookie) sends nothing to the backend either.
    incoming.cookies.set("tn_google", connecting("/account/profile", ""));
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe(
      "/account/profile?google=reauth",
    );
    expect(calls).toHaveLength(0);
  });

  it("an expired or refused grant asks for the password again", async () => {
    incoming.cookies.set("tn_auth", "session-token");
    incoming.cookies.set("tn_google", connecting());
    answers["/store/customers/me/google/connect"] = [403, { code: "reauth_required" }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe(
      "/account/profile?google=reauth",
    );
  });

  it("finish: the code goes to the connect route with the customer's session; no new session", async () => {
    incoming.cookies.set("tn_auth", "session-token");
    incoming.cookies.set("tn_google", connecting());
    answers["/store/customers/me/google/connect"] = [200, { connected: true }];
    const to = await finishGoogle(callback({ code: "c", state: STATE }));
    expect(calls.map((c) => c.url)).toEqual(["/store/customers/me/google/connect"]);
    expect(calls[0]!.headers.authorization).toBe("Bearer session-token");
    expect(JSON.parse(String(calls[0]!.body))).toMatchObject({ grant: GRANT });
    expect(setCookies.has("tn_auth")).toBe(false);
    expect(to).toBe("/account/profile?google=connected");
  });

  it("a Google account that belongs to another customer is refused", async () => {
    incoming.cookies.set("tn_auth", "session-token");
    incoming.cookies.set("tn_google", connecting("/bn/account/profile"));
    answers["/store/customers/me/google/connect"] = [409, { code: "linked_elsewhere" }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe(
      "/bn/account/profile?google=linked_elsewhere",
    );
  });

  it("cancelled at Google goes back to Profile", async () => {
    incoming.cookies.set("tn_google", connecting());
    expect(await finishGoogle(callback({ error: "access_denied" }))).toBe(
      "/account/profile?google=cancelled",
    );
  });
});
