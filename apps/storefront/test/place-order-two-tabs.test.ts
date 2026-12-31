import { FetchError } from "@medusajs/js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

// "Place Order" while another tab does something with the same cart (issue 1999).

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (name === "tn_cart" ? { name, value: "cart_1" } : undefined),
    has: (name: string) => name === "tn_cart",
    set: () => undefined,
    delete: () => undefined,
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  unstable_rethrow: (err: { to?: string }) => {
    if (err.to) throw err;
  },
}));
vi.mock("next/cache", () => ({ refresh: () => undefined, unstable_cache: <T>(fn: T) => fn }));

const cart = {
  id: "cart_1",
  currency_code: "bdt",
  items: [{ id: "line_1", quantity: 1, unit_price: 100, total: 100 }],
  item_total: 100,
  shipping_total: 0,
  total: 100,
};
const refused = (message: string) => async () => {
  throw new FetchError(message, "Conflict", 409);
};
const start = vi.fn();
const complete = vi.fn();
vi.mock("../src/lib/medusa.ts", () => ({
  medusa: () => ({
    store: {
      cart: {
        retrieve: async () => ({ cart }),
        update: async () => ({ cart }),
        addShippingMethod: async () => ({ cart }),
        complete,
      },
      payment: { initiatePaymentSession: start },
    },
  }),
}));
vi.mock("../src/lib/cart.ts", async (original) => ({
  ...(await original<object>()),
  getCart: async () => cart,
}));
vi.mock("../src/lib/checkout-data.ts", () => ({
  checkCartPrices: async () => ({ status: "ok", answer: null }),
  listShippingChoices: async () => [{ id: "so_pickup", pickup: true, code: "PICKUP" }],
  getPaymentMethods: async () => ({
    payment_methods: [
      { code: "showroom", provider_id: "pp_showroom_default" },
      { code: "bkash", provider_id: "pp_bkash_default" },
    ],
  }),
}));

const { placeOrder } = await import("../src/lib/actions/checkout.ts");
const order = (payment: string) => {
  const f = new FormData();
  const fields = { name: "Rahim Ahmed", phone: "01712345678", method: "so_pickup", terms: "on" };
  for (const [k, v] of Object.entries({ ...fields, payment })) f.append(k, v);
  return placeOrder({ status: "idle" }, f);
};
const ORDERED = "This cart is already completed: it has an order.";
const OPEN = "An online payment for this cart is open.";

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  start.mockReset().mockResolvedValue({ payment_collection: {} });
  complete.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("Place Order while another tab uses the cart", () => {
  it.each(["bkash", "showroom"])("%s, but the cart was just ordered: shows it", async (method) => {
    start.mockImplementation(refused(ORDERED));
    const asked = vi.fn<typeof fetch>(async () => Response.json({ order_id: "order_1" }));
    vi.stubGlobal("fetch", asked);
    await expect(order(method)).rejects.toMatchObject({ to: "/order-confirmed" });
    expect(asked.mock.calls.map(([url]) => url)).toEqual([
      "http://backend.test/store/orders/placed",
    ]);
  });

  it.each(["bkash", "showroom"])("%s, but the cart is gone: the cart is empty", async (method) => {
    start.mockImplementation(async () => {
      throw new FetchError("Cart with id: cart_1 not found", "Not Found", 404);
    });
    vi.stubGlobal("fetch", async () => Response.json({ code: "no_placed_order" }, { status: 404 }));
    expect(await order(method)).toMatchObject({ status: "empty" });
    expect(complete).not.toHaveBeenCalled();
  });

  it.each(["bkash", "showroom"])("%s, but an earlier payment has no order: says so", async (m) => {
    start.mockImplementation(refused("A payment for this cart is in progress."));
    await expect(order(m)).rejects.toMatchObject({ to: "/checkout/payment/return" });
    expect(complete).not.toHaveBeenCalled();
  });

  it("bkash, but another request held the cart too long: try again in a moment", async () => {
    start.mockImplementation(
      refused("The request conflicted with another request. You may retry the request"),
    );
    expect(await order("bkash")).toMatchObject({ status: "tryAgain" });
  });

  it("pay at showroom, but an online payment was just opened: checkout shows it", async () => {
    complete.mockImplementation(refused(OPEN));
    await expect(order("showroom")).rejects.toMatchObject({ to: "/checkout" });
  });
});
