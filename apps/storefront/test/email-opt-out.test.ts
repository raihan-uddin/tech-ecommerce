import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StopState } from "../src/lib/email-opt-out.ts";

// The button on /email-preferences and the mail app's one-click unsubscribe (issues 1738, 1718):
// what is sent to the backend, and each answer.

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" }),
  cookies: async () => ({
    get: (name: string) => (name === "tn_auth" ? { name, value: "session" } : undefined),
  }),
}));

const TOKEN = `s.salert_1.${"a".repeat(43)}`;
const UNDO = `emout_1.1800000000.${"b".repeat(43)}`;
let calls: { url: string; init: RequestInit }[] = [];
let answer: () => Response;
const json = (status: number, body: unknown, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  calls = [];
  answer = () => json(200, { ok: true, topic: "alerts", undo: UNDO });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { setEmails } = await import("../src/lib/actions/email-opt-out.ts");

const { GET, POST } = await import("../src/app/api/email-opt-out/route.ts");
const { isStopToken } = await import("../src/lib/email-opt-out.ts");

const press = (fields: Record<string, string>, prev: StopState = { status: "idle" }) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return setEmails(prev, form);
};

describe("stop these emails", () => {
  it("sends the token in the body with the shopper's IP, and never their session", async () => {
    expect(await press({ token: TOKEN })).toEqual({
      status: "stopped",
      topic: "alerts",
      undo: UNDO,
    });
    const [{ url, init }] = calls as [(typeof calls)[number]];
    expect(url).toBe("http://backend.test/store/email-opt-out");
    expect(JSON.parse(String(init.body))).toEqual({ token: TOKEN, action: "stop" });
    const headers = init.headers as Record<string, string>;
    expect(headers["x-forwarded-for"]).toBe("203.0.113.9");
    expect(headers.authorization).toBeUndefined();
  });

  it("undo sends the undo token of that stop, never the link, also after a failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const stopped = { topic: "alerts", undo: UNDO } as const;
    const sent = () => JSON.parse(String(calls.at(-1)!.init.body));
    answer = () => json(503, {});
    const failed = await press({ token: TOKEN }, { status: "stopped", ...stopped });
    expect(failed).toEqual({ status: "error", stopped });
    answer = () => json(200, { ok: true });
    expect(await press({ token: TOKEN }, failed)).toEqual({ status: "undone", topic: "alerts" });
    expect(sent()).toEqual({ token: UNDO, action: "undo" });
    answer = () => json(400, { code: "invalid_token" });
    expect(await press({ token: TOKEN }, failed)).toEqual({ status: "late" });
  });

  it("a cut-off or missing token is never sent", async () => {
    for (const token of ["", "s.salert_1", `${TOKEN} `, `${TOKEN}/../x`, "a".repeat(201)])
      expect(await press({ token })).toEqual({ status: "incomplete" });
    expect(calls).toEqual([]);
  });

  it("a token cut off anywhere is not whole: the page says so instead of calling the link dead", () => {
    // As the backend makes them: 26 characters after the id's prefix, 43 of signature.
    const stop = `s.salert_${"01K".padEnd(26, "Z")}.${"a-_9".repeat(11).slice(0, 43)}`;
    const undo = `emout_${"01K".padEnd(26, "Z")}.1800000000.${"b".repeat(43)}`;
    for (const token of [stop, undo]) {
      expect(isStopToken(token)).toBe(true);
      for (const length of [78, 60, 45])
        expect([length, isStopToken(token.slice(0, length))]).toEqual([length, false]);
      for (let length = 0; length < token.length; length++)
        expect([length, isStopToken(token.slice(0, length))]).toEqual([length, false]);
    }
  });

  it("a refused link, a limit and a failure are told apart, and the token is not logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    answer = () => json(400, { type: "not_allowed", code: "invalid_token" });
    expect(await press({ token: TOKEN })).toEqual({ status: "dead" });
    answer = () => json(429, {}, { "retry-after": "120" });
    expect(await press({ token: TOKEN })).toMatchObject({ status: "rate", minutes: 2 });
    answer = () => json(503, {});
    expect(await press({ token: TOKEN })).toMatchObject({ status: "error" });
    answer = () => {
      throw new Error(`no answer for ${TOKEN}`);
    };
    expect(await press({ token: TOKEN })).toMatchObject({ status: "error" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("salert_1");
  });
});

describe("POST /api/email-opt-out (one-click unsubscribe, RFC 8058)", () => {
  /** As a mail provider sends it: form body, no cookie, no Origin. */
  const oneClick = (query: string) =>
    POST(
      new Request(`https://shop.example.test/api/email-opt-out${query}`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "cf-connecting-ip": "198.51.100.7",
        },
        body: "List-Unsubscribe=One-Click",
      }),
    );

  it("stops, whatever else is asked, and keeps the undo token to itself", async () => {
    const res = await oneClick(`?token=${TOKEN}&action=undo`);
    expect([res.status, await res.text()]).toEqual([200, ""]);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ token: TOKEN, action: "stop" });
    expect((calls[0]!.init.headers as Record<string, string>)["x-forwarded-for"]).toBe(
      "198.51.100.7",
    );
  });

  it("no or a cut-off token is 400 and not sent; never a redirect", async () => {
    for (const query of ["", "?token=", "?token=s.cut"])
      expect((await oneClick(query)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("opened in a browser it goes on to the page, with the token after #, and stops nothing", () => {
    const open = (query: string) =>
      GET(new Request(`https://shop.example.test/api/email-opt-out${query}`));
    const res = open(`?token=${TOKEN}`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/email-preferences#token=${TOKEN}`);
    expect(res.headers.get("cache-control")).toBe("no-store");
    for (const query of ["", "?token=s.cut", "?token=//evil.example", "?token=%0d%0aX-A:b"])
      expect(open(query).headers.get("location")).toBe("/email-preferences");
    expect(calls).toEqual([]);
  });

  it("passes on a refused link and a limit; anything else is a 503, so the provider tries again", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [backend, status] of [
      [400, 400],
      [429, 429],
      [500, 503],
      [401, 503],
    ] as const) {
      answer = () => json(backend, {});
      expect((await oneClick(`?token=${TOKEN}`)).status).toBe(status);
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain("salert_1");
  });
});
