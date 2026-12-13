import { beforeEach, describe, expect, it, vi } from "vitest";

// "Continue with Google / Facebook" (#920) against a stubbed backend: the one-time state must come back to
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

type Call = { method: string; url: string; headers: Record<string, string> };
let calls: Call[] = [];
let answers: Record<string, [number, unknown]> = {};
const STATE = "a".repeat(64);
const GOOGLE = `https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=${STATE}`;

process.env.MEDUSA_BACKEND_URL = "http://backend.test";
process.env.GOOGLE_SIGN_IN = "on";
process.env.FACEBOOK_SIGN_IN = "on";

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
    });
    const [status, body] = answers[path] ?? [404, {}];
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  });
});

const { afterSignIn, finishSocial, providerState, loginWith, readPending, startSocial } =
  await import("../src/lib/social-sign-in.ts");
const startGoogle = (next: string) => startSocial("google", next);
const finishGoogle = (q: URLSearchParams) => finishSocial("google", q);

const pending = (next = "/bn/cart", provider = "google") =>
  JSON.stringify({ provider, state: STATE, next });
const callback = (q: Record<string, string>) => new URLSearchParams(q);

describe("providerState", () => {
  it("only Google's own https host, with a hex state", () => {
    expect(providerState("google", GOOGLE)).toBe(STATE);
    expect(
      providerState(
        "google",
        GOOGLE.replace("accounts.google.com", "accounts.google.com.evil.test"),
      ),
    ).toBeNull();
    expect(providerState("google", GOOGLE.replace("https:", "http:"))).toBeNull();
    expect(
      providerState("google", "https://accounts.google.com/o/oauth2/v2/auth?state=<x>"),
    ).toBeNull();
    expect(providerState("google", undefined)).toBeNull();
  });
});

describe("readPending / where to go", () => {
  it("`next` is always a same-site path", () => {
    expect(
      readPending(JSON.stringify({ provider: "google", state: "s", next: "//evil.test" })),
    ).toEqual({
      provider: "google",
      state: "s",
      next: "/",
      mode: "sign-in",
    });
    expect(readPending("not json")).toBeNull();
  });

  it("keeps the shopper's language", () => {
    expect(loginWith("failed", "google", "/bn/cart")).toBe(
      "/bn/account/login?social=failed&via=google&next=%2Fbn%2Fcart",
    );
    expect(afterSignIn("/cart", false)).toBe("/account/profile?add=phone&next=%2Fcart");
    expect(afterSignIn("/cart", true)).toBe("/cart");
  });
});

describe("startGoogle", () => {
  it("keeps state and next in an httpOnly cookie and goes to Google", async () => {
    expect(await startGoogle("/bn/cart")).toBe(GOOGLE);
    expect(JSON.parse(setCookies.get("tn_social")!)).toEqual({
      provider: "google",
      state: STATE,
      next: "/bn/cart",
      mode: "sign-in",
    });
    expect(calls[0]).toMatchObject({ method: "GET", url: "/auth/customer/google" });
    expect(calls[0]!.headers["x-forwarded-for"]).toBe("203.0.113.9");
  });

  it("an address that is not Google's is never followed", async () => {
    answers["/auth/customer/google"] = [200, { location: "https://evil.test/?state=" + STATE }];
    expect(await startGoogle("/")).toBe("/account/login?social=failed&via=google&next=%2F");
    expect(setCookies.has("tn_social")).toBe(false);
  });
});

describe("finishGoogle", () => {
  it("signs in: code to the backend, account step, refreshed token as the session", async () => {
    incoming.cookies.set("tn_social", pending("/cart"));
    const to = await finishGoogle(callback({ code: "c", state: STATE }));
    expect(calls.map((c) => c.url)).toEqual([
      "/auth/customer/google/callback",
      "/store/customers/google",
      "/auth/token/refresh",
    ]);
    expect(calls[1]!.headers.authorization).toBe("Bearer first");
    expect(setCookies.get("tn_auth")).toBe("session");
    expect(setCookies.get("tn_social")).toBe("");
    // No mobile number yet: the profile asks for it, then `next`.
    expect(to).toBe("/account/profile?add=phone&next=%2Fcart");
  });

  it("an account with a number goes straight to next", async () => {
    incoming.cookies.set("tn_social", pending("/cart"));
    answers["/store/customers/google"] = [200, { result: "linked", has_phone: true }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe("/cart");
  });

  it.each([
    ["no pending sign-in on this browser", null, { code: "c", state: STATE }],
    ["a state from another browser", pending(), { code: "c", state: "b".repeat(64) }],
    ["no code", pending(), { state: STATE }],
  ])("%s: refused before the backend is asked", async (_, cookie, q) => {
    if (cookie) incoming.cookies.set("tn_social", cookie);
    const to = await finishGoogle(callback(q as Record<string, string>));
    expect(to).toMatch(/\/account\/login\?social=failed&via=google/);
    expect(calls).toHaveLength(0);
    expect(setCookies.has("tn_auth")).toBe(false);
  });

  it("cancelled at Google", async () => {
    incoming.cookies.set("tn_social", pending("/cart"));
    expect(await finishGoogle(callback({ error: "access_denied" }))).toBe(
      "/account/login?social=cancelled&via=google&next=%2Fcart",
    );
  });

  it("an unverified email: no session", async () => {
    incoming.cookies.set("tn_social", pending("/cart"));
    answers["/store/customers/google"] = [403, { code: "email_not_verified" }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe(
      "/account/login?social=unverified&via=google&next=%2Fcart",
    );
    expect(setCookies.has("tn_auth")).toBe(false);
  });

  it("a refused code: no session", async () => {
    incoming.cookies.set("tn_social", pending("/cart"));
    answers["/auth/customer/google/callback"] = [401, {}];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toMatch(
      /social=failed&via=google/,
    );
    expect(setCookies.has("tn_auth")).toBe(false);
  });
});

describe("Facebook", () => {
  const FB = `https://www.facebook.com/v26.0/dialog/oauth?client_id=1&state=${STATE}`;

  it("only Facebook's own dialog page is followed", () => {
    expect(providerState("facebook", FB)).toBe(STATE);
    expect(
      providerState("facebook", FB.replace("www.facebook.com", "www.facebook.com.evil.test")),
    ).toBeNull();
    expect(providerState("facebook", FB.replace("/dialog/oauth", "/login"))).toBeNull();
    // A Google address is not a Facebook one.
    expect(providerState("facebook", GOOGLE)).toBeNull();
  });

  it("start and finish use the Facebook routes", async () => {
    answers["/auth/customer/facebook"] = [200, { location: FB }];
    answers["/auth/customer/facebook/callback"] = [200, { token: "first" }];
    answers["/store/customers/facebook"] = [200, { result: "created", has_phone: false }];
    expect(await startSocial("facebook", "/cart")).toBe(FB);
    incoming.cookies.set("tn_social", setCookies.get("tn_social")!);
    const to = await finishSocial("facebook", callback({ code: "c", state: STATE }));
    expect(calls.map((c) => c.url)).toEqual([
      "/auth/customer/facebook",
      "/auth/customer/facebook/callback",
      "/store/customers/facebook",
      "/auth/token/refresh",
    ]);
    expect(to).toBe("/account/profile?add=phone&next=%2Fcart");
  });

  it("a Google sign-in's state cannot finish a Facebook callback", async () => {
    incoming.cookies.set("tn_social", pending("/cart", "google"));
    expect(await finishSocial("facebook", callback({ code: "c", state: STATE }))).toBe(
      "/account/login?social=failed&via=facebook&next=%2Fcart",
    );
    expect(calls).toHaveLength(0);
  });
});

describe("an email already on an account (issue 920: never linked by email)", () => {
  it("back to sign-in with the 'sign in, then connect from Profile' message, no session", async () => {
    incoming.cookies.set("tn_social", pending("/cart"));
    answers["/store/customers/google"] = [409, { code: "email_in_use" }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe(
      "/account/login?social=in_use&via=google&next=%2Fcart",
    );
    expect(setCookies.has("tn_auth")).toBe(false);
  });
});

describe("Connect Google from Profile", () => {
  const connecting = (next = "/account/profile") =>
    JSON.stringify({ provider: "google", state: STATE, next, mode: "connect" });

  it("needs a signed-in customer", async () => {
    expect(await startSocial("google", "/account/profile", "connect")).toBe(
      "/account/login?social=failed&via=google&next=%2Faccount%2Fprofile",
    );
    expect(calls).toHaveLength(0);
  });

  it("start keeps the connect mode", async () => {
    incoming.cookies.set("tn_auth", "session-token");
    expect(await startSocial("google", "/account/profile", "connect")).toBe(GOOGLE);
    expect(JSON.parse(setCookies.get("tn_social")!)).toMatchObject({ mode: "connect" });
  });

  it("finish: the code goes to the connect route with the customer's session; no new session", async () => {
    incoming.cookies.set("tn_auth", "session-token");
    incoming.cookies.set("tn_social", connecting());
    answers["/store/customers/me/google/connect"] = [200, { connected: true }];
    const to = await finishGoogle(callback({ code: "c", state: STATE }));
    expect(calls.map((c) => c.url)).toEqual(["/store/customers/me/google/connect"]);
    expect(calls[0]!.headers.authorization).toBe("Bearer session-token");
    expect(setCookies.has("tn_auth")).toBe(false);
    expect(to).toBe("/account/profile?google=connected");
  });

  it("a Google account that belongs to another customer is refused", async () => {
    incoming.cookies.set("tn_auth", "session-token");
    incoming.cookies.set("tn_social", connecting("/bn/account/profile"));
    answers["/store/customers/me/google/connect"] = [409, { code: "linked_elsewhere" }];
    expect(await finishGoogle(callback({ code: "c", state: STATE }))).toBe(
      "/bn/account/profile?google=linked_elsewhere",
    );
  });

  it("cancelled at Google goes back to Profile", async () => {
    incoming.cookies.set("tn_social", connecting());
    expect(await finishGoogle(callback({ error: "access_denied" }))).toBe(
      "/account/profile?google=cancelled",
    );
  });
});

describe("Connect Facebook from Profile", () => {
  it("the code goes to the Facebook connect route; the result names Facebook", async () => {
    incoming.cookies.set("tn_auth", "session-token");
    incoming.cookies.set(
      "tn_social",
      JSON.stringify({
        provider: "facebook",
        state: STATE,
        next: "/account/profile",
        mode: "connect",
      }),
    );
    answers["/store/customers/me/facebook/connect"] = [200, { connected: true }];
    expect(await finishSocial("facebook", callback({ code: "c", state: STATE }))).toBe(
      "/account/profile?facebook=connected",
    );
    expect(calls.map((c) => c.url)).toEqual(["/store/customers/me/facebook/connect"]);
  });
});
