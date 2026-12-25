import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CartPrices } from "../src/lib/checkout-data.ts";

// Where "Place Order" sends the shopper to pay (issue 1887).

let sent = new Headers();
vi.mock("next/headers", () => ({
  headers: async () => sent,
  cookies: async () => ({
    get: (name: string) => (name === "tn_cart" ? { name, value: "cart_1" } : undefined),
    has: () => false,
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

const PAGE = "https://sandbox.payment.bkash.com/?paymentId=1";
const cart = {
  id: "cart_1",
  currency_code: "bdt",
  items: [{ id: "line_1", quantity: 1, unit_price: 100, total: 100 }],
  item_total: 100,
  shipping_total: 0,
  total: 100,
};
vi.mock("../src/lib/medusa.ts", () => ({
  medusa: () => ({
    store: {
      cart: {
        retrieve: async () => ({ cart }),
        update: async () => ({ cart }),
        addShippingMethod: async () => ({ cart }),
      },
      payment: {
        initiatePaymentSession: async () => ({
          payment_collection: {
            payment_sessions: [
              { provider_id: "pp_bkash_default", status: "pending", data: { redirect_url: PAGE } },
            ],
          },
        }),
      },
    },
  }),
}));
vi.mock("../src/lib/cart.ts", async (original) => ({
  ...(await original<object>()),
  getCart: async () => cart,
}));
let prices: CartPrices;
vi.mock("../src/lib/checkout-data.ts", () => ({
  checkCartPrices: async () => prices,
  listShippingChoices: async () => [{ id: "so_pickup", pickup: true, code: "PICKUP" }],
  getPaymentMethods: async () => ({
    payment_methods: [{ code: "bkash", provider_id: "pp_bkash_default" }],
  }),
}));

const { placeOrder } = await import("../src/lib/actions/checkout.ts");
type PlaceOrderState = Awaited<ReturnType<typeof placeOrder>>;
const order = (prev: PlaceOrderState = { status: "idle" }) => {
  const f = new FormData();
  const fields = { name: "Rahim Ahmed", phone: "01712345678", method: "so_pickup", terms: "on" };
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return placeOrder(prev, f);
};

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  prices = { status: "ok", answer: null };
});

describe("Place Order with an online payment", () => {
  it("goes straight to the payment page", async () => {
    sent = new Headers({ "next-action": "abc" });
    await expect(order()).rejects.toMatchObject({ to: PAGE });
  });

  it("a plain form post, before the scripts are ready: checkout, which links to that page", async () => {
    sent = new Headers();
    await expect(order()).rejects.toMatchObject({ to: "/checkout" });
  });

  it("a payment was opened in another tab while the prices were checked: checkout shows it", async () => {
    prices = { status: "open" };
    await expect(order()).rejects.toMatchObject({ to: "/checkout" });
  });

  it("the backend cannot change carts now: not placed, unless an earlier press may have", async () => {
    prices = { status: "tryAgain" };
    expect(await order()).toEqual({ status: "tryAgain" });
    expect(await order({ status: "noAnswer" })).toEqual({ status: "noAnswer" });
    expect(await order({ status: "unsure" })).toEqual({ status: "unsure" });
  });
});
