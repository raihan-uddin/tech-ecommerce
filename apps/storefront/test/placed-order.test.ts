import { afterEach, beforeEach, expect, it, vi } from "vitest";

// "Place order" pressed again after its answer was lost (issue 1847): the cart is an order by
// now. The backend decides whether this shopper may see it.

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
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

const TOKEN = "a1".repeat(16);
let answer: { status: number; body: unknown };
let calls: { path: string; body: string }[];

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";
  calls = [];
  jar.clear();
  jar.set("tn_cart", "cart_1");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    calls.push({ path: url.pathname + url.search, body: String(init?.body ?? "") });
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url.pathname === "/store/orders/placed") return json(answer.body, answer.status);
    if (url.pathname === "/store/carts/cart_1")
      return json({ cart: { id: "cart_1", completed_at: "2026-12-24T00:00:00Z", items: [{}] } });
    return json({ message: "unexpected" }, 500);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

import type { PlaceOrderState } from "../src/lib/actions/checkout.ts";
const { placeOrder } = await import("../src/lib/actions/checkout.ts");
const press = (locale = "en", prev: PlaceOrderState = { status: "idle" }) => {
  const form = new FormData();
  const fields = {
    name: "Rahim Ahmed",
    phone: "01712345678",
    terms: "on",
    locale,
    method: "delivery",
    "address.division": "dhaka",
    "address.district": "dhaka",
    "address.area": "Mirpur",
    "address.line": "House 12, Road 4",
  };
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  return placeOrder(prev, form).catch((e: { to?: string }) => e.to);
};

it("opens the confirmation of that order; nothing is placed or paid again", async () => {
  answer = { status: 200, body: { order_id: "order_1", order_token: TOKEN, pickup: true } };
  expect(await press("bn")).toBe("/bn/order-confirmed");
  expect(jar.get("tn_order")).toBe(`order_1:pickup:${TOKEN}`);
  expect(jar.has("tn_cart")).toBe(false);
  const sent = calls.find((c) => c.path === "/store/orders/placed")!;
  expect(JSON.parse(sent.body)).toMatchObject({ cart_id: "cart_1" });
  // No phone in an address, and no other call that could change something.
  expect(calls.some((c) => /1712345678/.test(c.path))).toBe(false);
  expect(calls.some((c) => /complete|payment/.test(c.path))).toBe(false);
});

it.each([404, 429])("%i: nothing to show, and nothing is remembered", async (status) => {
  answer = { status, body: { type: "x", message: "x" } };
  expect(await press()).toEqual({ status: "empty" });
  expect(jar.has("tn_order")).toBe(false);
});

it("the backend does not answer: call us, never 'could not place'", async () => {
  answer = { status: 503, body: { message: "down" } };
  expect(await press()).toEqual({ status: "unsure" });
});

// Issue 1976: an order without its payment record is not shown as placed.
it.each([
  ["running", "noAnswer"],
  ["unfinished", "unfinished"],
])("the order is %s: %s, and nothing is remembered", async (status, shown) => {
  answer = { status: 200, body: { status } };
  expect(await press()).toEqual({ status: shown });
  expect(jar.has("tn_order")).toBe(false);
  expect(jar.has("tn_cart")).toBe(true);
});

it("'press again' is followed by 'call us' only when the backend really could not answer", async () => {
  const lost: PlaceOrderState = { status: "noAnswer" };
  answer = { status: 200, body: { status: "running" } };
  expect(await press("en", lost)).toEqual(lost);
  answer = { status: 200, body: { order_id: "order_1", order_token: TOKEN, pickup: false } };
  expect(await press("en", lost)).toBe("/order-confirmed");
  jar.set("tn_cart", "cart_1");
  answer = { status: 503, body: { message: "down" } };
  expect(await press("en", lost)).toEqual({ status: "unsure" });
});
