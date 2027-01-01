import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The backend refuses a customer's cart to anyone without that customer's session (409): the
// storefront renews it once, keeps the new cart's id and goes on, and never swaps a cart whose
// payment is open.

const jar = new Map<string, { value: string; options?: { maxAge?: number } }>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)!.value } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string, options?: { maxAge?: number }) =>
      jar.set(name, { value, options }),
    delete: (name: string) => jar.delete(name),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
  unstable_rethrow: () => undefined,
}));
// "Add All to Cart" with one product that can be bought; the list itself is not the subject here.
vi.mock("../src/lib/wishlist.ts", async (original) => ({
  ...(await original<object>()),
  wishlistCartPlan: () => ({
    lines: [{ variant_id: "variant_1", quantity: 1, title: "Camera" }],
    skipped: [],
  }),
}));
vi.mock("next/cache", () => ({ refresh: () => undefined, unstable_cache: <T>(fn: T) => fn }));

let calls: string[] = [];
/** What the backend says about cart_old; anything else is the shopper's own cart. */
let old: "other" | "paying" | "paid" | "open" | "gone";
/** What the backend answers to "Cancel payment" of the shopper's own cart. */
let cancelled: string;
/** The shopper's own cart still has its payment. */
let open: boolean;
/** The state of that payment, its id, and whether the gateway answered when it was asked last. */
let session: string;
let paymentId: string;
let noAnswer: boolean;
/** Money came for it that the shop has to check (issue 2267). */
let needsCheck: boolean;
/** What the backend answers when it is asked about the open payment; null = it is down. */
let asked: string | null;
/** The backend finds out on a renewal that the old payment arrived. */
let renewal: { skipped: number; status: number; paid?: boolean; body?: string };
let completion: { status: number; body: unknown };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const REFUSED = {
  other: { code: "cart_not_yours", message: "This cart belongs to another customer." },
  paying: { code: "cart_paying", message: "A payment for this cart is in progress." },
  paid: { code: "cart_paid", message: "The payment for this cart was received." },
  open: { code: "cart_payment_open", message: "An online payment for this cart is open." },
};
const refusal = (why: keyof typeof REFUSED) => json({ type: "not_allowed", ...REFUSED[why] }, 409);

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";
  calls = [];
  old = "other";
  open = true;
  session = "pending";
  paymentId = "payses_1";
  noAnswer = false;
  needsCheck = false;
  asked = "settled";
  renewal = { skipped: 0, status: 200 };
  completion = {
    status: 400,
    body: { type: "not_allowed", message: "Session was not authorized with the provider." },
  };
  jar.clear();
  jar.set("tn_cart", { value: "cart_old" });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : null;
    const { pathname } = new URL(request ? request.url : String(input));
    calls.push(`${request?.method ?? init?.method ?? "GET"} ${pathname}`);
    if (pathname === "/store/carts/cart_old/renew") {
      if (renewal.paid) old = "paid";
      if (old === "paying" || old === "paid") return refusal(old);
      if (renewal.body) return new Response(renewal.body, { status: renewal.status });
      if (renewal.status !== 200) return json({ message: "down" }, renewal.status);
      return json({
        cart_id: "cart_new",
        lines: { line_old: "line_new" },
        skipped: renewal.skipped,
        total_changed: false,
      });
    }
    if (pathname === "/store/regions")
      return json({
        regions: [{ id: "reg_1", currency_code: "bdt", countries: [{ iso_2: "bd" }] }],
      });
    if (pathname === "/store/customers/me/wishlist") return json({ items: [], count: 0 });
    if (pathname === "/store/carts/cart_old/complete") {
      return json(completion.body, completion.status);
    }
    if (pathname === "/store/carts/cart_old/cancel-payment" && old === "open") {
      return json({ status: cancelled });
    }
    if (pathname === "/store/carts/cart_old/open-payment" && old === "open") {
      return asked ? json({ status: asked }) : json({ message: "down" }, 500);
    }
    // Reading the shopper's own cart works while its payment is open.
    if (pathname === "/store/carts/cart_old" && old === "open" && calls.at(-1)!.startsWith("GET")) {
      return json({
        cart: {
          id: "cart_old",
          items: [],
          currency_code: "bdt",
          payment_collection: {
            payment_sessions: open
              ? [
                  {
                    id: paymentId,
                    provider_id: "pp_bkash_default",
                    status: session,
                    data: { no_answer: noAnswer, needs_check: needsCheck },
                  },
                ]
              : [],
          },
        },
      });
    }
    if (pathname.startsWith("/store/carts/cart_old")) {
      return old === "gone"
        ? json({ type: "not_found", message: "Cart id not found: cart_old" }, 404)
        : refusal(old);
    }
    return json({
      cart: { id: "cart_new", items: [{ id: "line_new", quantity: 1 }], currency_code: "bdt" },
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { addBuilderPackage, addBundleToCart, addToCart, addWishlistToCart, buyAgain, updateLine } =
  await import("../src/lib/actions/cart.ts");
const { acceptQuotation } = await import("../src/lib/actions/builder-account.ts");
const { cancelPayment, confirmPayment, leavePaidCart } =
  await import("../src/lib/actions/checkout.ts");
const { GET } = await import("../src/app/api/cart/renew/route.ts");
const { GET: cartSummary } = await import("../src/app/api/cart/summary/route.ts");
const { pageCart } = await import("../src/lib/cart.ts");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const redirected = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { to?: string }) => e.to ?? Promise.reject(e),
  );
const renew = (query: string) =>
  redirected(
    GET({ nextUrl: new URL(`http://shop.test/api/cart/renew?${query}`) } as Parameters<
      typeof GET
    >[0]),
  );

describe("another customer's cart", () => {
  it("add to cart: renewed, then added to the new cart", async () => {
    const state = await addToCart(
      { status: "idle" },
      form({ variant_id: "variant_1", quantity: "1" }),
    );
    expect(state.status).toBe("added");
    expect(calls).toContain("POST /store/carts/cart_new/line-items");
    expect(jar.get("tn_cart")?.value).toBe("cart_new");
    expect(calls.filter((c) => c.endsWith("/renew"))).toHaveLength(1);
  });

  it("a quantity changed on a page opened before goes to the same product's new line", async () => {
    await updateLine({ status: "idle" }, form({ line_id: "line_old", quantity: "3" }));
    expect(calls).toContain("POST /store/carts/cart_new/line-items/line_new");
  });

  it("a page goes through the renew route and comes back; it cannot loop", async () => {
    expect(await redirected(pageCart("bn", "checkout"))).toBe(
      "/api/cart/renew?page=checkout&locale=bn",
    );
    expect(await renew("page=checkout&locale=bn")).toBe("/bn/checkout");
    expect(jar.get("tn_cart")?.value).toBe("cart_new");

    jar.set("tn_cart", { value: "cart_old" });
    renewal.skipped = 2;
    expect(await renew("page=checkout&locale=en")).toBe("/cart?skipped=2");

    jar.set("tn_cart", { value: "cart_old" });
    renewal.status = 500;
    expect(await renew("page=cart&locale=en")).toBe("/");
    expect(await renew("page=https://evil.test&locale=//evil.test")).toBe("/");
  });
});

describe("a 404 to the renewal (issue 2060)", () => {
  const add = () => addToCart({ status: "idle" }, form({ variant_id: "variant_1", quantity: "1" }));
  const addAll = () => addWishlistToCart({ status: "idle" }, form({ locale: "en" }));
  const answer = (message: string) => JSON.stringify({ type: "not_found", message });

  it("the backend's own: the cart is gone, so a new one is started", async () => {
    renewal = { skipped: 0, status: 404, body: answer("Cart with id: cart_old not found") };
    expect((await add()).status).toBe("added");
    expect(jar.get("tn_cart")?.value).toBe("cart_new");
    jar.set("tn_cart", { value: "cart_old" });
    expect((await addAll()).status).not.toBe("error");
    expect(jar.get("tn_cart")?.value).toBe("cart_new");
  });

  it.each([
    ["another one", answer("Not found")],
    ["with an HTML body", "<html>Cannot POST /store/carts/cart_old/renew</html>"],
  ])("%s: the cart stays, and the shopper can try again", async (_name, body) => {
    renewal = { skipped: 0, status: 404, body };
    expect((await add()).status).toBe("error");
    expect((await addAll()).status).toBe("error");
    expect(jar.get("tn_cart")?.value).toBe("cart_old");
    expect(calls).not.toContain("POST /store/carts");
  });
});

describe("the session ended while the shopper was paying", () => {
  beforeEach(() => {
    old = "paying";
    jar.set("tn_pay", { value: "delivery" });
  });

  it("the cart is never swapped: the return page settles the payment", async () => {
    expect(await renew("page=cart&locale=en")).toBe("/checkout/payment/return");
    expect(
      await redirected(
        addToCart({ status: "idle" }, form({ variant_id: "variant_1", quantity: "1" })),
      ),
    ).toBe("/checkout/payment/return");
    expect(jar.get("tn_cart")?.value).toBe("cart_old");
  });

  it("paid: the confirmation, for an hour only", async () => {
    completion = {
      status: 200,
      body: {
        type: "order",
        order: { id: "order_1" },
        order_token: "a1".repeat(16),
        guest_return: true,
      },
    };
    expect(await redirected(confirmPayment("en"))).toBe("/order-confirmed");
    expect(jar.get("tn_order")?.options?.maxAge).toBe(3600);
    // Marked, so the next sign-in on this browser clears it.
    expect(jar.get("tn_order")?.value).toMatch(/:returned$/);
    expect(jar.has("tn_cart")).toBe(false);
  });

  it("an order without the backend's mark keeps its week", async () => {
    completion = {
      status: 200,
      body: { type: "order", order: { id: "order_1" }, order_token: "a1".repeat(16) },
    };
    await redirected(confirmPayment("en"));
    expect(jar.get("tn_order")?.options?.maxAge).toBe(604800);
  });

  it("the order may not be shown to this shopper: nothing to confirm", async () => {
    completion = { status: 404, body: { type: "not_found", message: "not found" } };
    expect(await confirmPayment("en")).toEqual({ status: "none" });
    expect(jar.has("tn_order")).toBe(false);
  });

  it("the gateway said no: back to the checkout, which renews the cart", async () => {
    old = "other";
    completion = {
      status: 409,
      body: { type: "not_allowed", message: "This cart belongs to another customer." },
    };
    expect(await redirected(confirmPayment("en"))).toBe("/checkout?payment=failed");
  });

  it("a payment started long ago: asked for once more, then back to the checkout", async () => {
    old = "other";
    expect(await redirected(confirmPayment("en"))).toBe("/checkout?payment=failed");
    expect(calls).toContain("POST /store/carts/cart_old/complete");
    // Paid after all: the order is its customer's, so there is nothing to pay again.
    completion = { status: 409, body: { type: "not_allowed", ...REFUSED.paid } };
    expect(await confirmPayment("en")).toEqual({ status: "received" });
  });

  it("paid, but the order cannot be placed: told, and free to go on with a new cart", async () => {
    completion = { status: 409, body: { type: "conflict", message: "no inventory" } };
    expect(await confirmPayment("en")).toEqual({ status: "problem", canLeave: true });
    expect(jar.get("tn_cart")?.value).toBe("cart_old");
    await leavePaidCart();
    expect([jar.has("tn_cart"), jar.has("tn_pay")]).toEqual([false, false]);
  });

  it.each(["paying", "paid"] as const)("%s: every other way to fill the cart too", async (why) => {
    old = why;
    const to = "/bn/checkout/payment/return";
    const bundle = form({ locale: "bn", variant_id: "variant_1" });
    expect(await redirected(addBundleToCart({ status: "idle" }, bundle))).toBe(to);
    expect(await redirected(addWishlistToCart({ status: "idle" }, form({ locale: "bn" })))).toBe(
      to,
    );
    const again = form({ locale: "bn", variant_id: "variant_1", quantity: "1" });
    expect(await redirected(buyAgain(again))).toBe(to);
    expect(await redirected(acceptQuotation(form({ locale: "bn", id: "quote_1" })))).toBe(to);
    const pkg = { answers: {}, picks: {} } as unknown as Parameters<typeof addBuilderPackage>[0];
    expect(await redirected(addBuilderPackage(pkg, "bn"))).toBe(to);
    expect(jar.get("tn_cart")?.value).toBe("cart_old");
    expect(calls.some((c) => c.includes("cart_new"))).toBe(false);
  });

  it("a renewal finds the payment received: said until it was shown, then this browser starts afresh", async () => {
    const add = () =>
      addToCart({ status: "idle" }, form({ variant_id: "variant_1", quantity: "1" }));
    old = "other";
    renewal.paid = true;
    // The header asks on every page, usually first: no cart, and nothing is lost by it.
    const summary = await cartSummary();
    expect([summary.status, await summary.json()]).toEqual([200, { count: 0, subtotal: 0 }]);
    expect(jar.get("tn_cart")?.value).toBe("cart_old");
    expect(await redirected(add())).toBe("/checkout/payment/return");
    expect(await renew("page=checkout&locale=bn")).toBe("/bn/checkout/payment/return");

    expect(await confirmPayment("en")).toEqual({ status: "received" });
    expect(calls).not.toContain("POST /store/carts/cart_old/complete");
    // The page was closed before the answer arrived: the next visit says it again.
    expect(await confirmPayment("en")).toEqual({ status: "received" });
    await leavePaidCart();
    expect(jar.has("tn_cart")).toBe(false);
    expect(jar.has("tn_order")).toBe(false);
    expect(await confirmPayment("en")).toEqual({ status: "none" });
  });
});

describe("the shopper's own cart while its payment is open (issue 1887)", () => {
  beforeEach(() => {
    old = "open";
    jar.set("tn_pay", { value: "delivery" });
  });
  const cancel = () => cancelPayment({ status: "idle" }, form({ locale: "bn" }));

  it("every way to fill the cart leads to the cart page, and no second cart is made", async () => {
    const one = form({ locale: "bn", variant_id: "variant_1", quantity: "1" });
    const pkg = { answers: {}, picks: {} } as unknown as Parameters<typeof addBuilderPackage>[0];
    for (const add of [
      () => addToCart({ status: "idle" }, one),
      () => addBundleToCart({ status: "idle" }, one),
      () => addWishlistToCart({ status: "idle" }, form({ locale: "bn" })),
      () => buyAgain(one),
      () => acceptQuotation(form({ locale: "bn", id: "quote_1" })),
      () => addBuilderPackage(pkg, "bn"),
    ]) {
      expect(await redirected(add())).toBe("/bn/cart");
    }
    expect(jar.get("tn_cart")?.value).toBe("cart_old");
    expect(calls.some((c) => c.includes("cart_new"))).toBe(false);
  });

  it("cancelled: the same cart; without an answer nothing changes", async () => {
    cancelled = "unknown";
    expect(await cancel()).toEqual({ status: "unknown" });
    expect(jar.has("tn_pay")).toBe(true);
    cancelled = "cancelled";
    expect(await redirected(cancel())).toBe("/bn/cart?payment=cancelled");
    expect([jar.get("tn_cart")?.value, jar.has("tn_pay")]).toEqual(["cart_old", false]);
    expect(calls).not.toContain("POST /store/carts/cart_old/complete");
  });

  it("cancelled in another tab while this one comes back: nothing to confirm", async () => {
    completion = { status: 400, body: { message: "Payment sessions are required" } };
    const { fetch } = globalThis;
    vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
      const res = await fetch(...args);
      if (calls.at(-1)!.endsWith("/complete")) open = false;
      return res;
    });
    expect(await confirmPayment("en")).toEqual({ status: "none" });
  });

  it("asked too often: not sure, and the page stops asking (issue 2270)", async () => {
    completion = { status: 429, body: { type: "too_many_requests", message: "" } };
    expect(await confirmPayment("en", "payses_1")).toEqual({
      status: "unsure",
      limited: true,
      payment: "payses_1",
    });
  });

  it("replaced by a newer payment in another tab: that one is not touched (issue 2270)", async () => {
    paymentId = "payses_2";
    expect(await confirmPayment("en", "payses_1")).toEqual({ status: "replaced" });
    expect(calls).not.toContain("POST /store/carts/cart_old/complete");
    // A page that opens now is about the newer one.
    expect(await confirmPayment("en")).toEqual({ status: "pending", payment: "payses_2" });
  });

  describe("the payment is saved as failed (issue 2101)", () => {
    beforeEach(() => {
      session = "error";
    });
    /** Like the backend: the payment is open again after it was asked about once more. */
    const reopened = () => {
      const { fetch } = globalThis;
      vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
        const res = await fetch(...args);
        if (calls.at(-1)!.endsWith("/complete")) session = "pending";
        return res;
      });
    };

    it("paid after all: the order", async () => {
      completion = { status: 200, body: { type: "order", order: { id: "order_1" } } };
      expect(await redirected(confirmPayment("bn"))).toBe("/bn/order-confirmed");
    });

    it("paid, but there is no order: the payment is safe", async () => {
      completion = { status: 400, body: { message: "No shipping method selected" } };
      expect(await confirmPayment("en")).toEqual({ status: "problem" });
    });

    it("the gateway does not answer: not sure yet, never failed", async () => {
      reopened();
      noAnswer = true;
      expect(await confirmPayment("en")).toEqual({ status: "unsure", payment: "payses_1" });
      session = "error";
      noAnswer = false;
      expect(await confirmPayment("en")).toEqual({ status: "pending", payment: "payses_1" });
      // The complete answer says it: the gateway is not asked a second time (issue 2270).
      expect(calls.some((c) => c.endsWith("/open-payment"))).toBe(false);
    });

    it.each(["held", null])(
      "money came that the shop has to check: staff are told now, and the page says so (issue 2267): %s",
      async (answer) => {
        needsCheck = true;
        asked = answer;
        expect(await confirmPayment("en")).toEqual({ status: "problem" });
        expect(calls.filter((c) => c === "GET /store/carts/cart_old/open-payment")).toHaveLength(1);
      },
    );

    it("still failed: back to checkout", async () => {
      completion = {
        status: 400,
        body: { message: "Payment sessions are required to complete cart" },
      };
      expect(await redirected(confirmPayment("en"))).toBe("/checkout?payment=failed");
      expect(calls).toContain("POST /store/carts/cart_old/complete");
      expect(calls.some((c) => c.endsWith("/open-payment"))).toBe(false);
    });
  });

  it("paid after all: the order, with the reason; or the return page while it is not placed", async () => {
    cancelled = "paid";
    expect(await redirected(cancel())).toBe("/bn/checkout/payment/return");
    completion = {
      status: 200,
      body: { type: "order", order: { id: "order_1" }, order_token: "a1".repeat(16) },
    };
    expect(await redirected(cancel())).toBe("/bn/order-confirmed?payment=late");
    jar.set("tn_cart", { value: "cart_old" });
    cancelled = "ordered";
    expect(await redirected(cancel())).toBe("/bn/order-confirmed");
  });
});
