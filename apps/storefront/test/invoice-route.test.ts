import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The invoice download (issue 2113): when the PDF cannot be had, the customer goes back to the page
// the link was on (`back=order`: the account's order page, `back=confirmed`: the order
// confirmation), which says so; a link without it gets the status and one sentence.

let session: string | undefined;
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
  cookies: async () => ({
    get: (name: string) => (name === "tn_auth" && session ? { name, value: session } : undefined),
  }),
}));

vi.mock("next-intl/server", () => ({
  getTranslations:
    async ({ locale }: { locale: string }) =>
    (key: string) =>
      `${locale}:${key}`,
}));

let upstream: () => Response | Promise<Response>;

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  session = "jwt-1";
  upstream = () => new Response("%PDF", { headers: { "content-disposition": "inline" } });
  vi.stubGlobal("fetch", async () => upstream());
});
afterEach(() => vi.unstubAllGlobals());

const { GET } = await import("../src/app/api/account/orders/[id]/invoice/route.ts");
const ID = "order_01ABC";
const ask = (query: string, id = ID) =>
  GET(new Request(`http://shop.test/api/account/orders/${id}/invoice?${query}`), {
    params: Promise.resolve({ id }),
  });

describe("invoice download", () => {
  it("sends the PDF as an attachment, never cached", async () => {
    const res = await ask("locale=bn&back=order");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe("attachment");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it.each([
    ["order", `/account/orders/${ID}`],
    ["confirmed", "/order-confirmed"],
  ])("a backend error with back=%s: back to that page with a message", async (back, page) => {
    upstream = () => new Response(null, { status: 500 });
    const res = await ask(`locale=bn&back=${back}`);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`/bn${page}?invoice=failed`);
    expect(res.headers.get("cache-control")).toContain("no-store");
    // No answer at all.
    upstream = () => Promise.reject(new Error("down"));
    expect((await ask(`locale=en&back=${back}`)).headers.get("location")).toBe(
      `${page}?invoice=failed`,
    );
  });

  it.each(["order", "confirmed"])(
    "a session that ended with back=%s: the account's order page, which asks to sign in",
    async (back) => {
      session = undefined;
      const res = await ask(`locale=bn&back=${back}`);
      expect([res.status, res.headers.get("location")]).toEqual([303, `/bn/account/orders/${ID}`]);
      // The backend says so too (the token ran out).
      session = "jwt-old";
      upstream = () => new Response(null, { status: 401 });
      expect((await ask(`back=${back}`)).headers.get("location")).toBe(`/account/orders/${ID}`);
    },
  );

  it("the way back is one of our two pages, never an address from the request", async () => {
    upstream = () => new Response(null, { status: 500 });
    for (const back of ["https://evil.test/", "//evil.test", "/account", "constructor", "1", ""]) {
      const res = await ask(`locale=en&back=${encodeURIComponent(back)}`);
      expect([res.status, res.headers.get("location")]).toEqual([502, null]);
    }
  });

  it("not this customer's order stays a 404, also with a way back", async () => {
    upstream = () => new Response(null, { status: 404 });
    expect((await ask("back=order")).status).toBe(404);
    expect((await ask("back=confirmed")).status).toBe(404);
    expect((await ask("back=order", "../x")).status).toBe(404);
  });

  it("without a way back: the status, and one sentence in the shopper's language", async () => {
    upstream = () => new Response(null, { status: 500 });
    const res = await ask("locale=bn");
    expect([res.status, await res.text()]).toEqual([502, "bn:invoiceFailed"]);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("cache-control")).toContain("no-store");
    upstream = () => Promise.reject(new Error("down"));
    expect((await ask("locale=en")).status).toBe(502);
    session = undefined;
    expect((await ask("locale=en")).status).toBe(401);
  });
});
