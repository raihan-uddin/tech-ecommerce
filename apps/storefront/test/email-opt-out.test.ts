import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The buttons on /email-preferences (issues 1738, 1718): what is sent, and each answer.

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" }),
  cookies: async () => ({
    get: (name: string) => (name === "tn_auth" ? { name, value: "session" } : undefined),
  }),
}));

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
  answer = () => json(200, { ok: true, topic: "alerts" });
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

const TOKEN = `s.salert_1.${"a".repeat(43)}`;
const press = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return setEmails({ status: "idle" }, form);
};

describe("stop these emails", () => {
  it("sends the token in the body with the shopper's IP, and never their session", async () => {
    expect(await press({ token: TOKEN, action: "stop" })).toEqual({
      status: "stopped",
      topic: "alerts",
    });
    const [{ url, init }] = calls as [(typeof calls)[number]];
    expect(url).toBe("http://backend.test/store/email-opt-out");
    expect(JSON.parse(String(init.body))).toEqual({ token: TOKEN, action: "stop" });
    const headers = init.headers as Record<string, string>;
    expect(headers["x-forwarded-for"]).toBe("203.0.113.9");
    expect(headers.authorization).toBeUndefined();
  });

  it("turns them on again; anything but start means stop", async () => {
    answer = () => json(200, { ok: true, topic: "reviews" });
    expect(await press({ token: TOKEN, action: "start" })).toEqual({
      status: "started",
      topic: "reviews",
    });
    expect(await press({ token: TOKEN, action: "x" })).toMatchObject({ status: "stopped" });
  });

  it("a cut-off or missing token is never sent", async () => {
    for (const token of ["", "s.salert_1", `${TOKEN} `, `${TOKEN}/../x`, "a".repeat(201)])
      expect(await press({ token })).toEqual({ status: "incomplete" });
    expect(calls).toEqual([]);
  });

  it("a refused link, a limit and a failure are told apart, and the token is not logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    answer = () => json(400, { type: "not_allowed", code: "invalid_token" });
    expect(await press({ token: TOKEN })).toEqual({ status: "dead" });
    answer = () => json(429, {}, { "retry-after": "120" });
    expect(await press({ token: TOKEN })).toEqual({ status: "rate", minutes: 2 });
    answer = () => json(503, {});
    expect(await press({ token: TOKEN })).toEqual({ status: "error" });
    answer = () => {
      throw new Error(`no answer for ${TOKEN}`);
    };
    expect(await press({ token: TOKEN })).toEqual({ status: "error" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("salert_1");
  });
});
