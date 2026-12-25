import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceOrderState } from "../src/lib/actions/checkout.ts";

// Issue 1847: Place Order pressed again after the first answer was lost. The page must not say
// that there is no order while the first press may still make one.

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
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

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const CART = "/store/carts/cart_1";
// As Medusa's error handler words them.
const conflict = () =>
  json(
    {
      code: "invalid_state_error",
      type: "conflict",
      message:
        "The request conflicted with another request. You may retry the request with the provided Idempotency-Key.",
    },
    409,
  );
const locked = () => json({ type: "unknown_error", message: "An unknown error occurred." }, 500);
const completed = () =>
  json({ type: "invalid_data", message: "Cart cart_1 is already completed." }, 400);
const refused = () => json({ type: "not_allowed", message: "Cart is empty" }, 400);
const ordered = () => json({ type: "order", order: { id: "order_1" }, order_token: "t" });

/** Answers that differ from a cart that can be ordered, by "METHOD path". */
let answers: Record<string, () => Response>;

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";
  jar.clear();
  jar.set("tn_cart", "cart_1");
  answers = {};
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const cart = {
    id: "cart_1",
    items: [{ id: "line_1", quantity: 1, unit_price: 100, total: 100 }],
    item_total: 100,
    shipping_total: 0,
    total: 100,
    payment_collection: { id: "pay_1" },
  };
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const { pathname } = new URL(request ? request.url : String(input));
    const answer = answers[`${request?.method ?? init?.method ?? "GET"} ${pathname}`];
    if (answer) return answer();
    if (pathname === "/store/shipping-options") {
      const service_zone = { fulfillment_set: { type: "pickup" } };
      return json({ shipping_options: [{ id: "so_1", name: "Showroom", service_zone }] });
    }
    if (pathname === `${CART}/payment-methods`) {
      return json({ payment_methods: [{ provider_id: "pp_system_default", code: "showroom" }] });
    }
    if (pathname.startsWith("/store/payment-collections")) {
      return json({ payment_collection: { id: "pay_1" } });
    }
    if (pathname === `${CART}/complete`) return ordered();
    return json({ cart });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { placeOrder } = await import("../src/lib/actions/checkout.ts");

/** The state the page gets, or where it goes. */
const filled = (change: Record<string, string> = {}) => {
  const form = new FormData();
  const fields = { name: "Rahim Ahmed", phone: "01712345678", method: "so_1", terms: "on" };
  for (const [k, v] of Object.entries({ ...fields, ...change })) form.set(k, v);
  return form;
};
const press = (prev: "idle" | "noAnswer" | PlaceOrderState) => {
  const state = typeof prev === "string" ? { status: prev } : prev;
  return placeOrder(state, filled()).then(
    (s) => s.status,
    (e: { to?: string }) => e.to ?? Promise.reject(e),
  );
};

describe("Place Order", () => {
  it("places the order", async () => {
    expect(await press("idle")).toBe("/order-confirmed");
  });

  for (const step of [`POST ${CART}`, `POST ${CART}/shipping-methods`]) {
    it(`${step} waits for the first press in vain: no answer yet, not "failed"`, async () => {
      answers[step] = locked;
      expect(await press("noAnswer")).toBe("noAnswer");
      // Without an earlier press there is certainly no order.
      expect(await press("idle")).toBe("error");
    });

    it(`${step}: the first press became the order: the shopper sees it`, async () => {
      answers[step] = completed;
      expect(await press("noAnswer")).toBe("/order-confirmed");
      expect(jar.has("tn_cart")).toBe(false);
    });
  }

  it("the order exists but cannot be shown now: never that there is none", async () => {
    answers[`POST ${CART}`] = completed;
    answers[`POST ${CART}/complete`] = locked;
    expect(await press("idle")).toBe("noAnswer");
  });

  it("the price check meets the first press: no answer yet, or its order", async () => {
    answers[`POST ${CART}/prices`] = locked;
    expect(await press("noAnswer")).toBe("noAnswer");
    expect(await press("idle")).toBe("error");
    answers[`POST ${CART}/prices`] = conflict;
    expect(await press("idle")).toBe("noAnswer");
    answers[`POST ${CART}/prices`] = () => json({ type: "not_found", message: "" }, 404);
    expect(await press("noAnswer")).toBe("/order-confirmed");
  });

  it("another request is completing the cart: no answer yet", async () => {
    answers[`POST ${CART}/complete`] = conflict;
    expect(await press("idle")).toBe("noAnswer");
    expect(await press("noAnswer")).toBe("noAnswer");
  });

  it.each([
    "Promotion usage exceeds the limit.",
    "Promotion usage exceeds the budget limit.",
    "Promotion SAVE10 is not active.",
  ])("%s: today's total is asked at once, on every press", async (message) => {
    let checks = 0;
    const gone = {
      type: "not_allowed",
      code: "price_changed",
      message: "",
      changes: [],
      items_total: { from: 90, to: 100 },
      coupon_removed: "SAVE10",
    };
    answers[`POST ${CART}/prices`] = () =>
      ++checks === 1 ? json({ items_total: 90 }) : json(gone, 409);
    let orders = 0;
    answers[`POST ${CART}/complete`] = () => (
      orders++,
      json({ type: "not_allowed", message }, 400)
    );
    const three = [await press("idle"), await press("idle"), await press("idle")];
    expect(three).toEqual(Array(3).fill("price_changed"));
    // Only the first press got as far as the order.
    expect([orders, checks]).toEqual([1, 4]);

    // Refused twice with nothing to show: an error, and no third try.
    answers[`POST ${CART}/prices`] = () => json({ items_total: 100 });
    expect(await press("idle")).toBe("error");
    expect(orders).toBe(3);
  });

  it("a price question in between does not forget the lost answer", async () => {
    const ask = async (status: "noAnswer" | "idle") => {
      answers = {
        [`POST ${CART}/prices`]: () =>
          json(
            {
              type: "not_allowed",
              code: "price_changed",
              message: "",
              changes: [],
              items_total: { from: 90, to: 100 },
            },
            409,
          ),
      };
      const asked = await placeOrder({ status }, filled());
      expect(asked.status).toBe("price_changed");
      answers = { [`POST ${CART}`]: locked };
      return press(asked);
    };
    expect(await ask("noAnswer")).toBe("noAnswer");
    expect(await ask("idle")).toBe("error");
  });

  it("the stock ran out instead: it says so, and does not ask about prices", async () => {
    answers[`POST ${CART}/complete`] = () =>
      json({ type: "not_allowed", message: "Not enough stock for this cart." }, 400);
    expect(await press("idle")).toBe("stock");
  });

  for (const change of [{ phone: "12" }, { method: "so_gone" }, { payment: "gone" }] as Record<
    string,
    string
  >[]) {
    it(`a field error (${Object.keys(change)}) in between does not forget the lost answer`, async () => {
      const after = await placeOrder({ status: "noAnswer" }, filled(change));
      expect(after.status).toBe("invalid");
      const again = await placeOrder(after, filled(change));
      answers[`POST ${CART}`] = locked;
      expect(await press(again)).toBe("noAnswer");
      // Without a lost answer a field error is only that.
      delete answers[`POST ${CART}`];
      const plain = await placeOrder({ status: "idle" }, filled(change));
      answers[`POST ${CART}`] = locked;
      expect(await press(plain)).toBe("error");
    });
  }

  it("the backend refuses the order: there is none", async () => {
    answers[`POST ${CART}/complete`] = refused;
    expect(await press("noAnswer")).toBe("error");
  });
});
