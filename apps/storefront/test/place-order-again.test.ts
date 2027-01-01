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
const none = () => json({ type: "not_found", code: "no_placed_order", message: "" }, 404);
const found = () => json({ order_id: "order_1", order_token: "t", pickup: true });
const ordered = () => json({ type: "order", order: { id: "order_1" }, order_token: "t" });

const PLACED = "POST /store/orders/placed";
const lost = () => {
  throw new TypeError("fetch failed");
};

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
      return json({
        shipping_options: [{ id: "so_1", name: "Showroom", amount: 0, service_zone }],
      });
    }
    if (pathname === `${CART}/payment-methods`) {
      return json({ payment_methods: [{ provider_id: "pp_system_default", code: "showroom" }] });
    }
    if (pathname.startsWith("/store/payment-collections")) {
      return json({ payment_collection: { id: "pay_1" } });
    }
    if (pathname === `${CART}/complete`) return ordered();
    if (pathname === "/store/orders/placed") return none();
    return json({ cart });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { placeOrder } = await import("../src/lib/actions/checkout.ts");

/** The cart, 10 less with a coupon on it. */
const cartWith = (coupon?: string) => ({
  id: "cart_1",
  items: [{ id: "line_1", quantity: 1, unit_price: 100, total: coupon ? 90 : 100 }],
  item_total: coupon ? 90 : 100,
  shipping_total: 0,
  total: coupon ? 90 : 100,
  promotions: coupon ? [{ code: coupon, is_automatic: false }] : [],
  payment_collection: { id: "pay_1" },
});

const filled = (change: Record<string, string> = {}) => {
  const form = new FormData();
  const fields = { name: "Rahim Ahmed", phone: "01712345678", method: "so_1", terms: "on" };
  for (const [k, v] of Object.entries({ ...fields, ...change })) form.set(k, v);
  return form;
};
/** The state the page gets, or where it goes. */
const press = (prev: "idle" | "noAnswer" | "unsure" | "unfinished" | PlaceOrderState) => {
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
      answers[PLACED] = found;
      expect(await press("noAnswer")).toBe("/order-confirmed");
      expect(jar.has("tn_cart")).toBe(false);
    });
  }

  it("the order exists but cannot be shown now: never that there is none", async () => {
    answers[`POST ${CART}`] = completed;
    answers[PLACED] = locked;
    expect(await press("idle")).toBe("unsure");
  });

  // The last step: the connection is lost, or the backend fails (issue 1976).
  it.each([
    ["finished", found, "/order-confirmed"],
    ["running", () => json({ status: "running" }), "noAnswer"],
    ["unfinished", () => json({ status: "unfinished" }), "unfinished"],
    ["not there", none, "noAnswer"],
    ["not known (no connection)", lost, "unsure"],
    ["not known (asked too often)", () => json({ message: "" }, 429), "unsure"],
    ["not known (unclear answer)", () => json({}), "unsure"],
  ])("no answer to the last step, and the order is %s", async (_name, state, shown) => {
    for (const silent of [lost, locked]) {
      jar.set("tn_cart", "cart_1");
      let asked = 0;
      answers[`POST ${CART}/complete`] = silent;
      answers[PLACED] = () => (asked++, state());
      expect(await press("idle")).toBe(shown);
      expect(asked).toBe(1);
    }
  });

  it.each([
    ["running", "noAnswer"],
    ["unfinished", "unfinished"],
  ])("the cart answers with an earlier order that is %s: not shown as placed", async (p, shown) => {
    answers[`POST ${CART}/complete`] = () =>
      json({ type: "order", order: { id: "order_1" }, order_token: "t", order_progress: p });
    expect(await press("idle")).toBe(shown);
    expect(jar.has("tn_order")).toBe(false);
  });

  it('an answer "order" without an order number is no order (issue 2119)', async () => {
    answers[`POST ${CART}/complete`] = () => json({ type: "order" });
    expect(await press("idle")).toBe("unfinished");
    expect(jar.has("tn_order")).toBe(false);
  });

  it("Medusa answers with the cart instead of an order: failed, unless something is left of it", async () => {
    answers[`POST ${CART}/complete`] = () =>
      json({ type: "cart", cart: {}, error: { message: "Payment authorization failed" } });
    expect(await press("idle")).toBe("error");
    answers[PLACED] = () => json({ status: "unfinished" });
    expect(await press("idle")).toBe("unfinished");
  });

  it.each(["unsure", "unfinished"] as const)(
    "after %s, a press that fails early keeps the message",
    async (prev) => {
      answers[`POST ${CART}/prices`] = locked;
      expect(await press(prev)).toBe(prev);
    },
  );

  it("the price check meets the first press: no answer yet, or its order", async () => {
    answers[`POST ${CART}/prices`] = locked;
    expect(await press("noAnswer")).toBe("noAnswer");
    expect(await press("idle")).toBe("error");
    answers[`POST ${CART}/prices`] = conflict;
    expect(await press("idle")).toBe("noAnswer");
    answers[`POST ${CART}/prices`] = () =>
      json({ type: "not_found", code: "no_open_cart", message: "" }, 404);
    answers[PLACED] = found;
    expect(await press("noAnswer")).toBe("/order-confirmed");
  });

  it.each([
    ["without the code", () => json({ type: "not_found", message: "Cart not found" }, 404)],
    ["with an HTML body", () => new Response("<html>Cannot POST</html>", { status: 404 })],
  ])("another backend's 404 to the price check, %s: try again", async (_name, answer) => {
    answers[`POST ${CART}/prices`] = answer;
    answers[PLACED] = answer;
    expect(await press("idle")).toBe("error");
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

  it("the backend cannot check the prices for a moment (issue 1797): try again", async () => {
    answers[`POST ${CART}/prices`] = () =>
      json({ type: "unexpected_state", code: "try_again", message: "" }, 503);
    expect(await press("idle")).toBe("tryAgain");
    expect(await press("unsure")).toBe("unsure");
  });

  it.each([
    // `cartPriceGuard` and `keepDiscounts` in the backend: when a payment starts.
    ["price_changed", 409],
    ["not_allowed", 400],
  ])("a coupon taken as the payment starts (%s, %i): the notice names it", async (code, status) => {
    let onCart = true;
    answers[`GET ${CART}`] = () => json({ cart: cartWith(onCart ? "LAST10" : undefined) });
    answers["POST /store/payment-collections/pay_1/payment-sessions"] = () => {
      onCart = false;
      const message = "Prices in this cart have changed. Confirm today's total to continue.";
      return json({ type: "not_allowed", code, message }, status);
    };
    answers[`POST ${CART}/prices`] = () => json({ items_total: onCart ? 90 : 100 });
    expect(await placeOrder({ status: "idle" }, filled())).toMatchObject({
      status: "price_changed",
      changes: { coupon: "LAST10" },
    });
  });

  it("a price question in between does not forget the lost answer", async () => {
    const ask = async (status: "noAnswer" | "unsure" | "unfinished" | "idle") => {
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
    for (const status of ["noAnswer", "unsure", "unfinished"] as const) {
      expect(await ask(status)).toBe(status);
    }
    expect(await ask("idle")).toBe("error");
  });

  it("the cart became an order while a gateway payment was starting: that order opens", async () => {
    answers[`GET ${CART}/payment-methods`] = () =>
      json({ payment_methods: [{ provider_id: "pp_bkash_default", code: "bkash" }] });
    answers["POST /store/payment-collections/pay_1/payment-sessions"] = completed;
    answers[PLACED] = found;
    expect(await press("idle")).toBe("/order-confirmed");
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

  // What is known stays known, not only that something is (issue 1976).
  it.each(["unsure", "unfinished"] as const)(
    "after %s: a field error, pickup switched off or a product not sold in between keeps it",
    async (status) => {
      const between: [string, Record<string, string>, Record<string, () => Response>][] = [
        ["invalid", { phone: "12" }, {}],
        ["pickupOff", {}, { "GET /store/shipping-options": () => json({ shipping_options: [] }) }],
        [
          "unavailable",
          {},
          {
            [`POST ${CART}/prices`]: () =>
              json(
                {
                  type: "not_allowed",
                  code: "lines_unavailable",
                  message: "",
                  lines: [{ title: "X" }],
                },
                409,
              ),
          },
        ],
      ];
      for (const [shown, change, given] of between) {
        answers = given;
        const after = await placeOrder({ status }, filled(change));
        expect(after.status).toBe(shown);
        answers = { [`POST ${CART}`]: locked };
        expect(await press(after)).toBe(status);
      }
    },
  );

  it("the last step refuses pickup: there is no order, and nothing to remember", async () => {
    answers[`POST ${CART}/complete`] = () =>
      json({ type: "not_allowed", message: "Store pickup is not available" }, 400);
    const after = await placeOrder({ status: "noAnswer" }, filled());
    expect(after.status).toBe("pickupOff");
    answers = { [`POST ${CART}`]: locked };
    expect(await press(after)).toBe("error");
  });

  it("the session ended meanwhile: a cart that may be an order is not copied", async () => {
    let copies = 0;
    answers[`GET ${CART}`] = () =>
      json({ type: "conflict", message: "This cart belongs to another customer." }, 409);
    answers[`POST ${CART}/renew`] = () => (copies++, json({}, 500));
    for (const status of ["noAnswer", "unsure", "unfinished"] as const) {
      expect(await press(status)).toBe("unsure");
    }
    expect(copies).toBe(0);
    await press("idle");
    expect(copies).toBe(1);
  });

  describe("a payment is open, and the way back from the gateway was lost (issue 1887)", () => {
    const post = vi.fn();
    beforeEach(() => {
      post.mockReset();
      const session = { provider_id: "pp_bkash_default", status: "pending" };
      answers[`GET ${CART}`] = () =>
        json({
          cart: {
            id: "cart_1",
            items: [{ id: "line_1", quantity: 1 }],
            payment_collection: { id: "pay_1", payment_sessions: [session] },
          },
        });
      answers["POST /store/payment-collections/pay_1/payment-sessions"] = () => (post(), json({}));
    });

    it("paid at the gateway: the order is shown, and no second payment starts", async () => {
      for (const before of ["idle", "noAnswer", "unsure"] as const) {
        jar.set("tn_cart", "cart_1");
        expect(await press(before)).toBe("/order-confirmed");
        expect(jar.has("tn_cart")).toBe(false);
      }
      expect(post).not.toHaveBeenCalled();
    });

    it.each([
      ["not paid, or the gateway does not answer", () => json({ type: "cart", cart: {} })],
      ["the shop itself does not answer", lost],
      ["the order cannot be placed", refused],
    ])("%s: checkout, which asks the gateway before it offers to pay", async (_name, answer) => {
      answers[`POST ${CART}/complete`] = answer;
      expect(await press("idle")).toBe("/checkout");
      expect(post).not.toHaveBeenCalled();
    });

    it("the order is being placed now: the page that waits for it", async () => {
      answers[`POST ${CART}/complete`] = conflict;
      expect(await press("idle")).toBe("/checkout/payment/return");
      expect(post).not.toHaveBeenCalled();
    });
  });

  describe("the last payment failed: it is asked about before anything changes (issue 2101)", () => {
    const changed = vi.fn();
    /** The state of the payment after the backend asked the gateway. */
    let now: string;
    let asked: boolean;
    beforeEach(() => {
      changed.mockReset();
      now = "error";
      asked = false;
      answers[`GET ${CART}`] = () =>
        json({
          cart: {
            ...cartWith(),
            payment_collection: {
              id: "pay_1",
              payment_sessions: [
                { provider_id: "pp_nagad_default", status: asked ? now : "error" },
              ],
            },
          },
        });
      const ask =
        (body: object, status = 200) =>
        () => ((asked = true), json(body, status));
      // The backend's own answer while no payment of the cart is open.
      answers[`POST ${CART}/complete`] = ask(
        { type: "invalid_data", message: "Payment sessions are required to complete cart" },
        400,
      );
      answers[`GET ${CART}/open-payment`] = () => json({ status: "settled" });
      for (const step of [CART, `${CART}/prices`, `${CART}/shipping-methods`]) {
        answers[`POST ${step}`] = () => (changed(), json({ items_total: 100, cart: cartWith() }));
      }
    });

    it("paid after all: that order is shown", async () => {
      answers[`POST ${CART}/complete`] = ordered;
      expect(await press("idle")).toBe("/order-confirmed");
      expect(changed).not.toHaveBeenCalled();
    });

    it.each([
      ["no clear answer", undefined],
      ["paid, but the order cannot be placed", refused],
      ["the shop does not answer", lost],
      ["the shop fails before it asked", locked],
    ])("%s: checkout, and nothing changes", async (_name, answer) => {
      now = "pending";
      if (answer) answers[`POST ${CART}/complete`] = () => ((asked = answer === refused), answer());
      if (answer === locked) answers[`GET ${CART}/open-payment`] = locked;
      expect(await press("idle")).toBe("/checkout");
      expect(changed).not.toHaveBeenCalled();
    });

    it.each([
      ["staff decide about money that came", () => json({ status: "held" })],
      ["nobody can say whether money came", locked],
    ])("%s: checkout, and nothing changes (issue 2267)", async (_name, answer) => {
      answers[`GET ${CART}/open-payment`] = answer;
      expect(await press("idle")).toBe("/checkout");
      expect(changed).not.toHaveBeenCalled();
    });

    it("asked too often: the page that asks again, and nothing changes", async () => {
      answers[`POST ${CART}/complete`] = () => json({ message: "" }, 429);
      expect(await press("idle")).toBe("/checkout/payment/return");
      expect(changed).not.toHaveBeenCalled();
    });

    it("still failed: the order goes on", async () => {
      const still = answers[`POST ${CART}/complete`]!;
      let completes = 0;
      answers[`POST ${CART}/complete`] = () => (completes++ ? ordered() : still());
      expect(await press("idle")).toBe("/order-confirmed");
      expect(completes).toBe(2);
      expect(changed).toHaveBeenCalled();
    });
  });

  it("the session ended while an order of this cart is being placed: no answer yet", async () => {
    answers[`GET ${CART}`] = () =>
      json({ type: "conflict", message: "This cart belongs to another customer." }, 409);
    // As apps/backend src/lib/cart-owner.ts CART_BUSY says it.
    const message = "This cart is already being completed by another request.";
    answers[`POST ${CART}/renew`] = () =>
      json({ type: "conflict", code: "cart_busy", message }, 409);
    expect(await press("idle")).toBe("noAnswer");
  });

  it("the session ended just after another tab ordered this cart: that order is shown", async () => {
    answers[`GET ${CART}`] = () =>
      json({ type: "conflict", message: "This cart belongs to another customer." }, 409);
    // As apps/backend src/lib/cart-owner.ts says it, when the cart became an order.
    answers[`POST ${CART}/renew`] = () =>
      json({ type: "not_found", message: "Cart with id: cart_1 not found" }, 404);
    expect(await press("idle")).toBe("empty");
    answers[PLACED] = found;
    expect(await press("idle")).toBe("/order-confirmed");
  });

  it("the backend refuses the order: there is none", async () => {
    answers[`POST ${CART}/complete`] = refused;
    expect(await press("noAnswer")).toBe("error");
  });
});
