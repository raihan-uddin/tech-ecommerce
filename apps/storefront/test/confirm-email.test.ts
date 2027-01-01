import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Confirm your email (issue 1588): the server actions against a stubbed backend, following the
// contract of PR 1702 (apps/backend src/lib/email-confirmation.ts).

const cookies = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
  cookies: async () => ({
    has: (name: string) => cookies.has(name),
    get: (name: string) => (cookies.has(name) ? { name, value: cookies.get(name) } : undefined),
    set: (name: string, value: string) => cookies.set(name, value),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  unstable_rethrow: () => undefined,
}));

const CONFIRM = "/store/customers/email-confirm";
const OWN = "/store/customers/me/email-confirmation";
const EMAILS = "/store/customers/me/email-preferences";
const QUOTE = "/store/builder/cctv/quote/email";
type Answer = [status: number, body: unknown, headers?: Record<string, string>];
let answers: Record<string, Answer> = {};
let calls: { key: string; body: string; headers: Headers }[] = [];

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  cookies.clear();
  answers = {};
  calls = [];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}) => {
    const key = `${init.method ?? "GET"} ${new URL(url).pathname}`;
    calls.push({ key, body: String(init.body ?? ""), headers: new Headers(init.headers) });
    const [status, body, headers] = answers[key] ?? [500, {}];
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { addEmailWithNumber, confirmEmail, sendEmailConfirmation, setEmailPreference } =
  await import("../src/lib/actions/account.ts");
const { alertAccount, notifyMe, setPriceAlert } = await import("../src/lib/actions/demand.ts");
const { emailBuilderQuote } = await import("../src/lib/actions/builder-account.ts");
const { encodeState, DEFAULT_STATE } = await import("../src/lib/builder/state.ts");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const idle = { status: "idle" } as const;
const token = "aB3_-".repeat(9).slice(0, 43);
const confirm = (t = token) => confirmEmail(idle, form({ token: t }));

describe("confirmEmail: the button on the page an email link opens", () => {
  it("names the kind of link: confirmed, or an email change with its fresh session", async () => {
    answers[`POST ${CONFIRM}`] = [200, { ok: true, kind: "confirmed", holder: false }];
    expect(await confirm()).toEqual({ status: "confirmed", holder: false });
    expect(JSON.parse(calls[0]!.body)).toEqual({ token });
    expect(cookies.has("tn_auth")).toBe(false);

    answers[`POST ${CONFIRM}`] = [200, { ok: true, kind: "changed", token: "jwt-new" }];
    expect(await confirm()).toEqual({ status: "changed" });
    expect(cookies.get("tn_auth")).toBe("jwt-new");
  });

  it("signed in: tells the customer's own link from another account's", async () => {
    cookies.set("tn_auth", "jwt");
    const own = (confirmed: boolean) => {
      answers[`GET ${OWN}`] = [200, { email: "a@b.co", confirmed }];
    };
    answers[`POST ${CONFIRM}`] = [200, { ok: true, kind: "confirmed", holder: false }];
    for (const already of [true, false]) {
      own(already);
      expect(await confirm()).toEqual({ status: "other" });
    }
    // Their own, also when it was confirmed before from somewhere else (issue 2112).
    answers[`POST ${CONFIRM}`] = [200, { ok: true, kind: "confirmed", holder: true }];
    for (const already of [true, false]) {
      own(already);
      expect(await confirm()).toEqual({ status: "confirmed", holder: true });
    }

    answers[`POST ${CONFIRM}`] = [200, { ok: true, kind: "changed" }];
    expect(await confirm()).toEqual({ status: "other" });
    answers[`POST ${CONFIRM}`] = [200, { ok: true, kind: "changed", token: "jwt-2" }];
    expect(await confirm()).toEqual({ status: "changed" });
    // An ended session is nobody: the plain answer.
    answers[`GET ${OWN}`] = [401, {}];
    answers[`POST ${CONFIRM}`] = [200, { ok: true, kind: "confirmed", holder: false }];
    expect(await confirm()).toEqual({ status: "confirmed", holder: false });
  });

  it("a cut-off token is not sent at all", async () => {
    for (const t of ["", token.slice(1), `${token}x`, `${token.slice(1)}!`]) {
      expect(await confirm(t), t).toEqual({ status: "invalid" });
    }
    expect(calls).toEqual([]);
  });

  it("a refused token: expired signed out; signed in, already confirmed or a new link", async () => {
    answers[`POST ${CONFIRM}`] = [400, { code: "invalid_token" }];
    expect(await confirm()).toEqual({ status: "expired", resend: null });
    expect(calls.map((c) => c.key)).toEqual([`POST ${CONFIRM}`]);

    cookies.set("tn_auth", "jwt");
    const own = (email: string | null, confirmed: boolean) => {
      answers[`GET ${OWN}`] = [200, { email, confirmed }];
    };
    own("a@b.co", true);
    expect(await confirm()).toEqual({ status: "already", email: "a@b.co" });
    own("a@b.co", false);
    expect(await confirm()).toEqual({ status: "expired", resend: "a@b.co" });
    own(null, false);
    expect(await confirm()).toEqual({ status: "expired", resend: null });
    answers[`GET ${OWN}`] = [500, {}];
    expect(await confirm()).toEqual({ status: "expired", resend: null });
  });

  it("taken address, rate limit and an outage", async () => {
    answers[`POST ${CONFIRM}`] = [409, { code: "email_in_use" }];
    expect(await confirm()).toEqual({ status: "taken" });
    answers[`POST ${CONFIRM}`] = [429, {}, { "retry-after": "900" }];
    expect(await confirm()).toEqual({ status: "rate", minutes: 15 });
    answers[`POST ${CONFIRM}`] = [502, {}];
    expect(await confirm()).toEqual({ status: "error" });
  });
});

describe("addEmailWithNumber: a link that staff started asks for the number (issue 2000)", () => {
  const staff = `s.${token}`;
  const add = (phone: string, t = staff) => addEmailWithNumber(idle, form({ token: t, phone }));

  it("sends the number with the token, and names each answer", async () => {
    answers[`POST ${CONFIRM}`] = [200, { ok: true, kind: "changed" }];
    expect(await add("+880 1712-345678")).toEqual({ status: "done" });
    expect(JSON.parse(calls[0]!.body)).toEqual({ token: staff, phone: "01712345678" });
    answers[`POST ${CONFIRM}`] = [400, { code: "invalid_token" }];
    expect(await add("01712345678")).toEqual({ status: "refused" });
    answers[`POST ${CONFIRM}`] = [409, { code: "email_in_use" }];
    expect(await add("01712345678")).toEqual({ status: "taken" });
    answers[`POST ${CONFIRM}`] = [429, {}, { "retry-after": "900" }];
    expect(await add("01712345678")).toEqual({ status: "rate", minutes: 15 });
    answers[`POST ${CONFIRM}`] = [502, {}];
    expect(await add("01712345678")).toEqual({ status: "error" });
  });

  it("a number that is not one, or another kind of token, is not sent", async () => {
    expect(await add("12345")).toEqual({ status: "invalid", errors: { phone: "invalid" } });
    expect(await add("01712345678", token)).toEqual({ status: "refused" });
    expect(await confirm(staff)).toEqual({ status: "invalid" });
    expect(calls).toEqual([]);
  });
});

describe("sendEmailConfirmation: send the link again", () => {
  const send = (fields = {}) =>
    sendEmailConfirmation(idle, form({ locale: "bn", next: "/bn/account", ...fields }));

  it("asks in the page's language, with the session and no address", async () => {
    cookies.set("tn_auth", "jwt");
    answers[`POST ${OWN}`] = [200, { status: "sent" }];
    expect(await send()).toEqual({ status: "sent" });
    expect(JSON.parse(calls[0]!.body)).toEqual({ locale: "bn" });
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer jwt");
    answers[`POST ${OWN}`] = [200, { status: "confirmed" }];
    expect(await send()).toEqual({ status: "already" });
  });

  it("tells the two limits apart, and says when email is off", async () => {
    answers[`POST ${OWN}`] = [429, { type: "too_many_requests" }, { "retry-after": "900" }];
    expect(await send()).toEqual({ status: "rate", minutes: 15 });
    answers[`POST ${OWN}`] = [429, { code: "recipient_limit" }, { "retry-after": "86400" }];
    expect(await send()).toEqual({ status: "daily" });
    answers[`POST ${OWN}`] = [503, { code: "email_unavailable" }];
    expect(await send()).toEqual({ status: "unavailable" });
    answers[`POST ${OWN}`] = [409, { code: "no_email" }];
    expect(await send()).toEqual({ status: "error" });
  });

  it("an ended session: sign in, then back; never to another site", async () => {
    answers[`POST ${OWN}`] = [401, {}];
    const to = (next: string) =>
      send({ next }).then(
        () => null,
        (e: { to?: string }) => e.to,
      );
    expect(await to("/bn/account/alerts")).toBe("/bn/account/login?next=%2Fbn%2Faccount%2Falerts");
    expect(await to("//evil.test")).toBe("/bn/account/login?next=%2Fbn%2Faccount");
  });
});

describe("the email switches on the profile page (issue 1718)", () => {
  const press = (receive: string, before: boolean) =>
    setEmailPreference({ status: "idle", receive: before }, form({ receive, locale: "bn" }));

  it("sends the choice with the session and no address", async () => {
    cookies.set("tn_auth", "jwt");
    answers[`POST ${EMAILS}`] = [
      200,
      { confirmed: true, topics: { reviews: true, alerts: false } },
    ];
    expect(await press("", true)).toEqual({ status: "saved", receive: false });
    expect(JSON.parse(calls[0]!.body)).toEqual({ topic: "alerts", receive: false });
    expect(calls[0]!.headers.get("authorization")).toBe("Bearer jwt");
    expect(await press("1", false)).toEqual({ status: "saved", receive: true });
    await setEmailPreference(
      { status: "idle", receive: true },
      form({ topic: "reviews", receive: "", locale: "en" }),
    );
    expect(JSON.parse(calls.at(-1)!.body)).toEqual({ topic: "reviews", receive: false });
  });

  it("not confirmed or not saved: the switch stays as it was; an ended session signs in again", async () => {
    answers[`POST ${EMAILS}`] = [409, { code: "email_not_confirmed" }];
    expect(await press("", true)).toEqual({ status: "confirm", receive: true });
    answers[`POST ${EMAILS}`] = [500, {}];
    expect(await press("1", false)).toEqual({ status: "error", receive: false });
    answers[`POST ${EMAILS}`] = [401, {}];
    await expect(press("", true)).rejects.toMatchObject({
      to: "/bn/account/login?next=%2Fbn%2Faccount%2Fprofile",
    });
  });
});

describe("alerts of a signed-in customer go to the account's address", () => {
  const alert = { variant_id: "v1", email: "Rahim@example.test", locale: "en" };
  const price = { ...alert, price: "1000", target_amount: "900" };
  beforeEach(() => {
    answers["POST /store/demand/alerts"] = [201, { ok: true }];
    answers["POST /store/demand/price-alerts"] = [201, { ok: true }];
  });

  it("a guest is not asked anything", async () => {
    expect(await notifyMe(idle, form(alert))).toEqual({ status: "sent" });
    expect(calls.map((c) => c.key)).toEqual(["POST /store/demand/alerts"]);
    expect(await alertAccount()).toBeNull();
  });

  it("the form can ask before sending: the address, or why the alert would wait (issue 2141)", async () => {
    cookies.set("tn_auth", "jwt");
    answers[`GET ${EMAILS}`] = [200, { confirmed: true, topics: { reviews: true, alerts: true } }];
    answers[`GET ${OWN}`] = [200, { email: "rahim@example.test", confirmed: true }];
    expect(await alertAccount()).toEqual({ to: "rahim@example.test" });
    answers[`GET ${OWN}`] = [200, { email: "rahim@example.test", confirmed: false }];
    expect(await alertAccount()).toBe("unconfirmed");
    answers[`GET ${OWN}`] = [200, { email: "rahim@example.test", confirmed: true }];
    answers[`GET ${EMAILS}`] = [200, { confirmed: true, topics: { reviews: true, alerts: false } }];
    expect(await alertAccount()).toBe("off");
    // Not known: the guest's form.
    answers[`GET ${OWN}`] = [500, {}];
    expect(await alertAccount()).toBeNull();
  });

  it("says where it goes, or why it waits: not confirmed, or alert emails turned off", async () => {
    cookies.set("tn_auth", "jwt");
    const cases: [email: string | null, confirmed: boolean, alerts: boolean, own?: unknown][] = [
      ["rahim@example.test", true, true],
      ["rahim@example.test", true, false, "off"],
      ["rahim@example.test", false, true, "unconfirmed"],
      ["other@example.test", true, true, { to: "other@example.test" }],
      [null, false, true, "unconfirmed"],
    ];
    for (const [email, confirmed, alerts, own] of cases) {
      answers[`GET ${OWN}`] = [200, { email, confirmed }];
      answers[`GET ${EMAILS}`] = [200, { confirmed: true, topics: { reviews: true, alerts } }];
      const flag = own ? { own } : {};
      expect(await notifyMe(idle, form(alert))).toEqual({ status: "sent", ...flag });
      expect(await setPriceAlert(idle, form(price))).toEqual({
        status: "sent",
        amount: 900,
        ...flag,
      });
    }
    // The flag cannot be read: the usual answer, no false warning.
    answers[`GET ${OWN}`] = [500, {}];
    expect(await notifyMe(idle, form(alert))).toEqual({ status: "sent" });
  });
});

describe("emailBuilderQuote", () => {
  it("tells an unconfirmed email from a package that cannot be quoted", async () => {
    cookies.set("tn_auth", "jwt");
    const p = encodeState({ ...DEFAULT_STATE, step: 7 });
    for (const [code, status] of [
      ["email_not_confirmed", "email_not_confirmed"],
      ["no_email", "no_email"],
      ["package_not_ready", "not_ready"],
    ]) {
      answers[`POST ${QUOTE}`] = [409, { type: "not_allowed", code }];
      expect(await emailBuilderQuote(idle, form({ p, locale: "en" }))).toEqual({ status });
    }
  });
});
