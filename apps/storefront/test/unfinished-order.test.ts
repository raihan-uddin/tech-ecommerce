import { FetchError } from "@medusajs/js-sdk";
import { beforeEach, expect, it, vi } from "vitest";

// Something went wrong while the order was being placed (issue 1976). A cart that is marked as
// ordered cannot be used again and staff may see the order: the shopper is asked to call.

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

let closed = false;
const cart = () => ({
  id: "cart_1",
  currency_code: "bdt",
  items: [{ id: "line_1", quantity: 1 }],
  completed_at: closed ? "2026-12-24T10:00:00Z" : null,
});
const complete = vi.fn();
const retrieve = vi.fn(async () => ({ cart: cart() }));
vi.mock("../src/lib/medusa.ts", () => ({
  medusa: () => ({
    store: {
      cart: {
        retrieve,
        update: async () => ({ cart: cart() }),
        addShippingMethod: async () => ({ cart: cart() }),
        complete,
      },
      payment: { initiatePaymentSession: async () => ({ payment_collection: {} }) },
    },
  }),
}));
vi.mock("../src/lib/checkout-data.ts", () => ({
  listShippingChoices: async () => [{ id: "so_pickup", pickup: true, code: "PICKUP" }],
  getPaymentMethods: async () => ({
    payment_methods: [{ code: "showroom", provider_id: "pp_showroom_default" }],
  }),
}));

const { placeOrder } = await import("../src/lib/actions/checkout.ts");

const order = () => {
  const f = new FormData();
  const fields = { name: "Rahim Ahmed", phone: "01712345678", method: "so_pickup", terms: "on" };
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return placeOrder({ status: "idle" }, f);
};
const breaks = (leavesClosed: boolean) =>
  complete.mockImplementation(async () => {
    closed = leavesClosed;
    throw new FetchError("Internal", "Internal Server Error", 500);
  });

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  closed = false;
  jar.clear();
  jar.set("tn_cart", "cart_1");
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

it("the cart is still open: the shopper can try again", async () => {
  breaks(false);
  expect(await order()).toEqual({ status: "error" });
});

it("the cart is marked as ordered: call us, also when they press the button again", async () => {
  breaks(true);
  expect(await order()).toEqual({ status: "unfinished" });
  complete.mockClear();
  expect(await order()).toEqual({ status: "unfinished" });
  expect(complete).not.toHaveBeenCalled();
});

it("Medusa answers with the cart instead of an order: the same", async () => {
  complete.mockImplementation(async () => {
    closed = true;
    return { type: "cart", cart: cart(), error: { message: "Payment authorization failed" } };
  });
  expect(await order()).toEqual({ status: "unfinished" });
});

it("nothing in the cart, or paid at a gateway meanwhile: not told that it failed", async () => {
  closed = true;
  jar.set("tn_pay", "pickup");
  expect(await order()).toEqual({ status: "empty" });
  jar.clear();
  expect(await order()).toEqual({ status: "empty" });
});

it("the backend cannot be asked: the usual message", async () => {
  complete.mockImplementation(async () => {
    retrieve.mockRejectedValueOnce(new TypeError("fetch failed"));
    throw new TypeError("fetch failed");
  });
  expect(await order()).toEqual({ status: "error" });
});
