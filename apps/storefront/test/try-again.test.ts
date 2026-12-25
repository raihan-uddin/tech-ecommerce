import { FetchError } from "@medusajs/js-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The backend cannot take cart changes or orders for a moment (503, issue 1797): the shopper is
// told so once, the cart stays, and nobody hears "problem with your payment" or "sold out".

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

let provider = "pp_system_default";
const cart = () => ({
  id: "cart_1",
  currency_code: "bdt",
  items: [{ id: "line_1", quantity: 1, unit_price: 100, total: 100 }],
  item_total: 100,
  shipping_total: 0,
  total: 100,
  payment_collection: {
    payment_sessions: [{ provider_id: provider, status: "pending" }],
  },
});
const busy = async () => {
  throw new FetchError("Please try again in a moment.", "Service Unavailable", 503);
};
const createLineItem = vi.fn();
const complete = vi.fn(busy);
const update = vi.fn();
const startPayment = vi.fn(async () => ({ payment_collection: {} }));
let method = { code: "showroom", provider_id: "pp_system_default" };
vi.mock("../src/lib/medusa.ts", () => ({
  medusa: () => ({
    store: {
      cart: {
        retrieve: async () => ({ cart: cart() }),
        update,
        addShippingMethod: async () => ({ cart: cart() }),
        createLineItem,
        complete,
      },
      payment: { initiatePaymentSession: () => startPayment() },
    },
  }),
}));
vi.mock("../src/lib/cart.ts", async (original) => ({
  ...(await original<object>()),
  getCart: async () => cart(),
}));
const checkCartPrices = vi.fn();
vi.mock("../src/lib/checkout-data.ts", () => ({
  checkCartPrices,
  listShippingChoices: async () => [{ id: "so_pickup", pickup: true, code: "PICKUP" }],
  getPaymentMethods: async () => ({
    payment_methods: [method],
  }),
}));

const { confirmPayment, placeOrder } = await import("../src/lib/actions/checkout.ts");
const { addBundleToCart, buyAgain } = await import("../src/lib/actions/cart.ts");

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const order = () =>
  form({ name: "Rahim Ahmed", phone: "01712345678", method: "so_pickup", terms: "on" });

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  provider = "pp_system_default";
  jar.clear();
  jar.set("tn_cart", "cart_1");
  createLineItem.mockReset().mockImplementation(busy);
  update.mockReset().mockResolvedValue({ cart: cart() });
  complete.mockReset().mockImplementation(busy);
  method = { code: "showroom", provider_id: "pp_system_default" };
  checkCartPrices.mockReset().mockResolvedValue({ status: "ok", answer: null });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("the backend says: try again in a moment", () => {
  it("placing the order: its own message, and the cart stays", async () => {
    expect(await placeOrder({ status: "idle" }, order())).toEqual({ status: "tryAgain" });
    expect(complete).toHaveBeenCalledTimes(1);
    update.mockImplementation(busy);
    expect(await placeOrder({ status: "idle" }, order())).toEqual({ status: "tryAgain" });
    expect(complete).toHaveBeenCalledTimes(1);
    checkCartPrices.mockResolvedValue({ status: "tryAgain" });
    expect(await placeOrder({ status: "idle" }, order())).toEqual({ status: "tryAgain" });
    expect(update).toHaveBeenCalledTimes(2);
    expect(jar.get("tn_cart")).toBe("cart_1");
  });

  it.each(["noAnswer", "unsure", "unfinished"] as const)(
    "after %s an order may exist: nobody says that it was not placed",
    async (status) => {
      expect(await placeOrder({ status }, order())).toEqual({ status });
      update.mockImplementation(busy);
      expect(await placeOrder({ status }, order())).toEqual({ status });
      checkCartPrices.mockResolvedValue({ status: "tryAgain" });
      expect(await placeOrder({ status }, order())).toEqual({ status });
    },
  );

  it("back from the payment page: still being confirmed, not a problem", async () => {
    provider = "pp_bkash_default";
    expect(await confirmPayment("en")).toEqual({ status: "pending" });
    expect(jar.get("tn_cart")).toBe("cart_1");
  });

  it("several products at once: asks once, not once for every product", async () => {
    expect(
      await addBundleToCart({ status: "idle" }, form({ variant_id: ["v1", "v2", "v3"] })),
    ).toEqual({ status: "error" });
    expect(createLineItem).toHaveBeenCalledTimes(1);
    const again = buyAgain(form({ variant_id: ["v1", "v2"], quantity: ["1", "1"] }));
    await expect(again).rejects.toMatchObject({ to: expect.stringContaining("again=error") });
    expect(createLineItem).toHaveBeenCalledTimes(2);
  });

  it("some products were added before: the rest are named as not added", async () => {
    createLineItem.mockResolvedValueOnce({ cart: { ...cart(), items: [] } });
    const state = await addBundleToCart(
      { status: "idle" },
      form({ variant_id: ["v1", "v2", "v3"] }),
    );
    expect(state).toMatchObject({ status: "added", skipped: 2 });
    expect(createLineItem).toHaveBeenCalledTimes(2);
  });
});

// Issue 1795: the shopper paid, came back without the return page and presses "Place order" again.
describe("ordering again with an open payment, and the products are sold out", () => {
  const SHORT = "Some variant does not have the required inventory";
  beforeEach(() => {
    provider = "pp_bkash_default";
    method = { code: "bkash", provider_id: "pp_bkash_default" };
    complete.mockRejectedValue(new FetchError(SHORT, "Bad Request", 400));
  });

  it("paid: to the page that says the payment is safe; staff get the line", async () => {
    startPayment.mockRejectedValueOnce(
      new FetchError("A payment for this cart is in progress.", "Conflict", 409),
    );
    expect(await placeOrder({ status: "idle" }, order())).toEqual({
      status: "redirect",
      url: "/checkout/payment/return",
    });
    expect(console.error).toHaveBeenCalledWith(
      `[payments] cart cart_1: paid at gateway? completion failed: ${SHORT}`,
    );
  });

  it("cash on delivery while staff decide about the payment: the same page, no order", async () => {
    method = { code: "showroom", provider_id: "pp_system_default" };
    startPayment.mockRejectedValueOnce(
      new FetchError("A payment for this cart is in progress.", "Conflict", 409),
    );
    const before = complete.mock.calls.length;
    expect(await placeOrder({ status: "idle" }, order())).toEqual({
      status: "redirect",
      url: "/checkout/payment/return",
    });
    expect(complete.mock.calls.length - before).toBeLessThanOrEqual(1); // the open payment, first
  });

  it("not paid: the stock message", async () => {
    startPayment.mockRejectedValueOnce(new FetchError(SHORT, "Bad Request", 400));
    expect(await placeOrder({ status: "idle" }, order())).toEqual({ status: "stock" });
  });
});
