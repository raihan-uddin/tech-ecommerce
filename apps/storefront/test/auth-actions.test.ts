import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The sign-in server actions (#214-#216) against a stubbed backend: every call carries the
// shopper's IP in x-forwarded-for (M2, #734 review: the backend rate-limits per IP), never an old
// session, and the request bodies follow the phonepass contract (apps/backend/README.md).

const incoming = { headers: new Headers(), cookies: new Map<string, string>() };
const setCookies = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => incoming.headers,
  cookies: async () => ({
    get: (name: string) =>
      incoming.cookies.has(name) ? { name, value: incoming.cookies.get(name) } : undefined,
    set: (name: string, value: string) => setCookies.set(name, value),
    delete: (name: string) => setCookies.set(name, ""),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

type Call = { url: string; body: Record<string, unknown>; headers: Record<string, string> };
let calls: Call[] = [];
/** Answers per path: [status, body, headers]. Unlisted paths answer 200 {}. */
let answers: Record<string, [number, unknown, Record<string, string>?]> = {};

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  incoming.headers = new Headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" });
  // An old session cookie must not be sent with the auth calls.
  incoming.cookies = new Map([["tn_auth", "old-session"]]);
  setCookies.clear();
  calls = [];
  answers = {};
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push({
      url: path,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
      headers: init.headers as Record<string, string>,
    });
    const [status, body, headers] = answers[path] ?? [200, {}];
    // A string body is plain text (the backend's 201 "Created"), anything else JSON.
    return typeof body === "string"
      ? new Response(body, { status, headers: { "content-type": "text/plain", ...headers } })
      : new Response(JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json", ...headers },
        });
  });
});
afterEach(() => vi.unstubAllGlobals());

const { register, requestReset, resetPassword, signIn } =
  await import("../src/lib/actions/auth.ts");
const { changePassword } = await import("../src/lib/actions/account.ts");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const pass = `${"x".repeat(9)}1`;
const redirected = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { to?: string }) => e.to ?? Promise.reject(e),
  );

function expectShopperIp() {
  expect(calls.length).toBeGreaterThan(0);
  for (const c of calls) {
    expect(c.headers["x-forwarded-for"], c.url).toBe("203.0.113.9");
    if (c.url.startsWith("/auth/")) expect(c.headers.authorization, c.url).toBeUndefined();
  }
}

describe("auth server actions", () => {
  it("sign in: {identifier, password}, shopper IP, session cookie, then next", async () => {
    answers["/auth/customer/phonepass"] = [200, { token: "jwt-1" }];
    const to = await redirected(
      signIn(
        { status: "idle" },
        form({ identifier: "+8801712345678", password: pass, next: "/cart" }),
      ),
    );
    expect(to).toBe("/cart");
    expect(calls[0]).toMatchObject({
      url: "/auth/customer/phonepass",
      body: { identifier: "01712345678", password: pass },
    });
    expect(setCookies.get("tn_auth")).toBe("jwt-1");
    // Issue 788: the header's flag, with nothing about the customer in it.
    expect(setCookies.get("tn_signed_in")).toBe("1");
    expectShopperIp();
  });

  it("sign in: 401 is the generic denial; 429 tells the wait from Retry-After", async () => {
    answers["/auth/customer/phonepass"] = [401, { message: "Wrong phone/email or password" }];
    const f = form({ by: "email", identifier: "a@b.co", password: pass });
    expect(await signIn({ status: "idle" }, f)).toEqual({ status: "denied" });
    expect(calls[0]!.body).toEqual({ identifier: "a@b.co", password: pass });
    answers["/auth/customer/phonepass"] = [429, {}, { "retry-after": "900" }];
    expect(await signIn({ status: "idle" }, f)).toEqual({ status: "rate", minutes: 15 });
    expectShopperIp();
  });

  it("sign in: a reset the backend could not finish asks for a new link; other failures do not", async () => {
    const send = () =>
      signIn({ status: "idle" }, form({ identifier: "01712345678", password: pass }));
    answers["/auth/customer/phonepass"] = [500, { code: "reset_unfinished" }];
    expect(await send()).toEqual({ status: "unfinished" });
    expect(setCookies.has("tn_auth")).toBe(false);
    answers["/auth/customer/phonepass"] = [500, {}];
    expect(await send()).toEqual({ status: "error" });
  });

  it("password change: says when Google sign-in was removed", async () => {
    const send = () =>
      changePassword(
        { status: "idle" },
        form({ current_password: pass, new_password: `${pass}2`, confirm: `${pass}2` }),
      );
    answers["/store/customers/me/password"] = [200, { ok: true, token: "j", google_removed: true }];
    expect(await send()).toEqual({ status: "done", googleRemoved: true });
    answers["/store/customers/me/password"] = [200, { ok: true, token: "j" }];
    expect(await send()).toEqual({ status: "done", googleRemoved: false });
  });

  it("register: registration token → customer (no phone, email optional) → login", async () => {
    answers["/auth/customer/phonepass/register"] = [200, { token: "reg-1" }];
    answers["/auth/customer/phonepass"] = [200, { token: "jwt-2" }];
    const to = await redirected(
      register(
        { status: "idle" },
        form({ first_name: "Rahim", phone: "01712345678", password: pass, terms: "on" }),
      ),
    );
    expect(to).toBe("/");
    expect(calls.map((c) => c.url)).toEqual([
      "/auth/customer/phonepass/register",
      "/store/customers",
      "/auth/customer/phonepass",
    ]);
    expect(calls[0]!.body).toEqual({ phone: "01712345678", password: pass });
    expect(calls[1]!.headers.authorization).toBe("Bearer reg-1");
    expect(calls[1]!.body).not.toHaveProperty("email");
    expect(calls[1]!.body).not.toHaveProperty("phone");
    expect(calls[1]!.headers).not.toHaveProperty("x-medusa-locale");
    expectShopperIp();
  });

  it("register on /bn: the confirm-your-email link is asked for in Bangla (issue 1588)", async () => {
    answers["/auth/customer/phonepass/register"] = [200, { token: "reg-1" }];
    answers["/auth/customer/phonepass"] = [200, { token: "jwt-2" }];
    const fields = { first_name: "Rahim", phone: "01712345678", password: pass, terms: "on" };
    await redirected(
      register({ status: "idle" }, form({ ...fields, email: "a@b.co", locale: "bn" })),
    );
    expect(calls[1]).toMatchObject({
      url: "/store/customers",
      headers: { "x-medusa-locale": "bn" },
    });
  });

  it("register: 429 from the customer call tells the wait, like the other calls (issue 2164)", async () => {
    answers["/auth/customer/phonepass/register"] = [200, { token: "reg-1" }];
    answers["/store/customers"] = [429, {}, { "retry-after": "900" }];
    const fields = { first_name: "Rahim", phone: "01712345678", password: pass, terms: "on" };
    expect(await register({ status: "idle" }, form(fields))).toEqual({
      status: "rate",
      minutes: 15,
    });
    expect(setCookies.get("tn_auth")).toBeUndefined();
  });

  it("register: 409 phone_taken offers sign in with the number", async () => {
    answers["/auth/customer/phonepass/register"] = [409, { code: "phone_taken" }];
    const state = await register(
      { status: "idle" },
      form({ first_name: "Rahim", phone: "01712345678", password: pass, terms: "on" }),
    );
    expect(state).toEqual({ status: "taken", phone: "01712345678" });
    expectShopperIp();
  });

  it("register: an email in use is its own answer, from either backend call (issue 2111)", async () => {
    const f = () =>
      form({
        first_name: "Rahim",
        phone: "01712345678",
        email: "a@b.co",
        password: pass,
        terms: "on",
      });
    // The register call refuses it before a login is made.
    answers["/auth/customer/phonepass/register"] = [409, { code: "email_in_use" }];
    expect(await register({ status: "idle" }, f())).toEqual({ status: "emailTaken" });
    expect(calls.map((c) => c.url)).toEqual(["/auth/customer/phonepass/register"]);
    // The email got its account between the two calls: the customer call refuses it.
    answers["/auth/customer/phonepass/register"] = [200, { token: "reg-1" }];
    answers["/store/customers"] = [409, { type: "conflict", code: "email_in_use" }];
    expect(await register({ status: "idle" }, f())).toEqual({ status: "emailTaken" });
    // No session and no "account made" marker after a refusal.
    expect(setCookies.has("tn_auth")).toBe(false);
    expect(setCookies.has("tn_signed_up")).toBe(false);
    // Any other refusal stays the general error.
    answers["/store/customers"] = [422, { type: "duplicate_error" }];
    expect(await register({ status: "idle" }, f())).toEqual({ status: "error" });
  });

  it("register: the next page is told that the account was made, and whether a link was sent", async () => {
    answers["/auth/customer/phonepass/register"] = [200, { token: "reg-1" }];
    answers["/auth/customer/phonepass"] = [200, { token: "jwt-2" }];
    const fields = { first_name: "Rahim", phone: "01712345678", password: pass, terms: "on" };
    await redirected(register({ status: "idle" }, form(fields)));
    expect(setCookies.get("tn_signed_up")).toBe("1");
    await redirected(register({ status: "idle" }, form({ ...fields, email: "a@b.co" })));
    expect(setCookies.get("tn_signed_up")).toBe("email");
  });

  it("forgot: {identifier, locale}, same answer for any email", async () => {
    answers["/auth/customer/phonepass/reset-password"] = [201, "Created"]; // the real answer: plain text
    expect(await requestReset({ status: "idle" }, form({ email: "A@B.co", locale: "bn" }))).toEqual(
      { status: "sent" },
    );
    expect(calls[0]!.body).toEqual({ identifier: "a@b.co", locale: "bn" });
    // Anything but bn is English.
    await requestReset({ status: "idle" }, form({ email: "a@b.co", locale: "xx" }));
    expect(calls[1]!.body).toMatchObject({ locale: "en" });
    expectShopperIp();
  });

  it("reset: {token, password}; 401 is an expired link", async () => {
    expect(
      await resetPassword({ status: "idle" }, form({ token: "t1", password: pass, confirm: pass })),
    ).toEqual({ status: "done" });
    expect(calls[0]!.body).toEqual({ token: "t1", password: pass });
    answers["/auth/customer/phonepass/update"] = [401, {}];
    expect(
      await resetPassword({ status: "idle" }, form({ token: "t1", password: pass, confirm: pass })),
    ).toEqual({ status: "expired" });
    expectShopperIp();
  });

  it("reset: a reset the backend could not finish asks for a new link; other failures do not", async () => {
    const send = () =>
      resetPassword({ status: "idle" }, form({ token: "t1", password: pass, confirm: pass }));
    answers["/auth/customer/phonepass/update"] = [500, { code: "reset_unfinished" }];
    expect(await send()).toEqual({ status: "unfinished" });
    answers["/auth/customer/phonepass/update"] = [500, {}];
    expect(await send()).toEqual({ status: "error" });
  });

  it("register and forgot: the Turnstile token goes on the protected call only (issue 34)", async () => {
    const token = { "cf-turnstile-response": "tok-1" };
    await redirected(
      register(
        { status: "idle" },
        form({ first_name: "Rahim", phone: "01712345678", password: pass, terms: "on", ...token }),
      ),
    );
    const sent = Object.fromEntries(calls.map((c) => [c.url, c.headers["x-turnstile-token"]]));
    expect(sent["/auth/customer/phonepass/register"]).toBe("tok-1");
    // Single use: never on the calls that follow (customer, login).
    expect(sent["/store/customers"]).toBeUndefined();
    expect(sent["/auth/customer/phonepass"]).toBeUndefined();
    calls = [];
    await requestReset({ status: "idle" }, form({ email: "a@b.co", ...token }));
    expect(calls[0]!.headers["x-turnstile-token"]).toBe("tok-1");
  });

  it("register and forgot: 403 turnstile_failed asks to try again (issue 34)", async () => {
    const refused: [number, unknown] = [403, { type: "turnstile_failed", message: "x" }];
    answers["/auth/customer/phonepass/register"] = refused;
    answers["/auth/customer/phonepass/reset-password"] = refused;
    expect(
      await register(
        { status: "idle" },
        form({ first_name: "Rahim", phone: "01712345678", password: pass, terms: "on" }),
      ),
    ).toEqual({ status: "bot" });
    expect(await requestReset({ status: "idle" }, form({ email: "a@b.co" }))).toEqual({
      status: "bot",
    });
  });
});
