import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// "Buy again" (issue 2113): "sold out" is said only when the backend refused the products. A
// backend that fails says nothing about them, so the customer is asked to try again.

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => jar.set(name, value),
    delete: (name: string) => jar.delete(name),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  unstable_rethrow: () => undefined,
}));
vi.mock("next/cache", () => ({ refresh: () => undefined, unstable_cache: <T>(fn: T) => fn }));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The backend's answer to each added line, in order; then 200. */
let lines: number[] = [];
/** The backend's answer to everything but a line. */
let cart = 200;

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";
  jar.clear();
  jar.set("tn_cart", "cart_1");
  lines = [];
  cart = 200;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const { pathname } = new URL(input instanceof Request ? input.url : String(input));
    if (pathname.endsWith("/line-items")) {
      const status = lines.shift() ?? 200;
      if (status !== 200) return json({ type: "invalid_data", message: "no" }, status);
    } else if (cart !== 200) {
      return json({ message: "down" }, cart);
    }
    return json({ cart: { id: "cart_1", items: [], currency_code: "bdt" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { buyAgain } = await import("../src/lib/actions/cart.ts");

const order = (locale = "en") => {
  const f = new FormData();
  f.set("locale", locale);
  for (const id of ["variant_1", "variant_2"]) {
    f.append("variant_id", id);
    f.append("quantity", "1");
  }
  return f;
};
const to = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { to?: string }) => e.to ?? Promise.reject(e),
  );

describe("buy again", () => {
  it("every line refused by the backend: the products cannot be ordered", async () => {
    lines = [400, 404];
    expect(await to(buyAgain(order()))).toBe("/account/orders?again=failed");
  });

  it("the backend fails on every line: try again, nothing about the products", async () => {
    lines = [500, 500];
    expect(await to(buyAgain(order("bn")))).toBe("/bn/account/orders?again=error");
    // One failure is enough: nobody knows whether that product can be ordered.
    lines = [400, 503];
    expect(await to(buyAgain(order()))).toBe("/account/orders?again=error");
    // Too many requests, a busy cart and an ended session say nothing about the product either.
    for (const status of [429, 409, 401]) {
      lines = [status, status];
      expect(await to(buyAgain(order()))).toBe("/account/orders?again=error");
    }
  });

  it("the cart cannot be read: try again", async () => {
    cart = 500;
    expect(await to(buyAgain(order()))).toBe("/account/orders?again=error");
  });

  it("some lines added: the cart opens and counts the rest", async () => {
    lines = [200, 400];
    expect(await to(buyAgain(order()))).toBe("/cart?skipped=1");
    expect(await to(buyAgain(order()))).toBe("/cart");
  });
});
