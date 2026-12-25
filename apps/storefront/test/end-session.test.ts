import { FetchError } from "@medusajs/js-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// What the browser keeps of a customer after their session ends: nothing (sign-out, a session the
// backend refuses, an expired one), while a guest's own confirmation page is never touched.

const jar = new Map<string, string>();
/** The signed-in customer, null when the backend refuses the session, or an outage. */
let customer: { id: string } | null | Error = null;
const retrieveOrder = vi.fn(async () => ({ order: { id: "order_1" } }));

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
}));
vi.mock("../src/lib/account.ts", () => ({
  currentCustomer: async () => {
    if (customer instanceof Error) throw customer;
    return customer;
  },
}));
vi.mock("../src/lib/medusa.ts", () => ({
  medusa: () => ({
    store: {
      order: { retrieve: retrieveOrder },
      cart: {
        retrieve: async () => ({
          cart: {
            id: "cart_1",
            payment_collection: {
              payment_sessions: [{ provider_id: "pp_bkash_default", status: "pending" }],
            },
          },
        }),
        complete: async () => ({ type: "order", order: { id: "order_1" }, order_token: TOKEN }),
      },
    },
  }),
}));

// Built here, not written out: a 32-hex literal looks like a key to the secret scan.
const TOKEN = "a1".repeat(16);
const GUEST_ORDER = `order_1:delivery:${TOKEN}`;
const OWN_ORDER = `${GUEST_ORDER}:account`;
/** Not the customer's: these outlive every session. */
const KEPT = { NEXT_LOCALE: "bn", tn_recent: "prod_1" };
const PRIVATE = { tn_auth: "jwt", tn_signed_in: "1", tn_cart: "cart_1", tn_pay: "delivery" };

const { clearEndedSession, signIn, signOut } = await import("../src/lib/actions/auth.ts");
const { confirmPayment } = await import("../src/lib/actions/checkout.ts");
const { getPlacedOrder } = await import("../src/lib/order.ts");

const fill = (values: Record<string, string>) =>
  Object.entries({ ...KEPT, ...values }).forEach(([k, v]) => jar.set(k, v));
const redirected = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { to?: string }) => e.to ?? Promise.reject(e),
  );

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  jar.clear();
  customer = null;
  vi.stubGlobal("fetch", async () => Response.json({ token: "jwt-new" }));
});
afterEach(() => vi.unstubAllGlobals());

describe("sign out", () => {
  it.each([OWN_ORDER, GUEST_ORDER])("clears the session, cart, payment and order %#", async (o) => {
    fill({ ...PRIVATE, tn_order: o });
    customer = { id: "cus_1" };
    expect(await redirected(signOut(new FormData()))).toBe("/");
    expect(Object.fromEntries(jar)).toEqual(KEPT);
  });
});

describe("a session the backend refuses, on the login page", () => {
  it("gets the same clean-up as signing out", async () => {
    fill({ ...PRIVATE, tn_order: OWN_ORDER });
    await clearEndedSession();
    expect(Object.fromEntries(jar)).toEqual(KEPT);
  });

  it.each([{ id: "cus_1" }, new Error("backend down")])(
    "keeps everything when the session is good, or cannot be checked %#",
    async (c) => {
      fill({ ...PRIVATE, tn_order: OWN_ORDER });
      customer = c;
      await clearEndedSession();
      expect(Object.fromEntries(jar)).toEqual({ ...KEPT, ...PRIVATE, tn_order: OWN_ORDER });
    },
  );
});

describe("the confirmation page's order", () => {
  it("placed signed in: gone once nobody is signed in", async () => {
    fill({ tn_order: OWN_ORDER });
    expect(await getPlacedOrder()).toBeNull();
    customer = { id: "cus_1" };
    expect(await getPlacedOrder()).toMatchObject({ order: { id: "order_1" } });
    customer = new Error("backend down");
    expect(await getPlacedOrder()).toMatchObject({ order: { id: "order_1" } });
  });

  it("placed as a guest: shown again and again, without a session", async () => {
    fill({ tn_order: GUEST_ORDER });
    expect(await getPlacedOrder()).toMatchObject({ order: { id: "order_1" } });
    expect(await getPlacedOrder()).toMatchObject({ order: { id: "order_1" } });
  });
});

describe("the confirmation page's order while the backend gives no answer (issue 2109)", () => {
  const failing = (err: Error) => {
    retrieveOrder.mockRejectedValueOnce(err);
    return getPlacedOrder();
  };

  it("no answer or a failure: the order was placed, its details come later", async () => {
    fill({ tn_order: `order_1:pickup:${TOKEN}` });
    for (const err of [
      new TypeError("fetch failed"),
      new FetchError("Bad Gateway", "Bad Gateway", 502),
      new FetchError("Service Unavailable", "Service Unavailable", 503),
    ]) {
      expect(await failing(err)).toEqual({ order: null, pickup: true });
    }
  });

  it("an order the backend does not show to this visitor: nothing is claimed", async () => {
    fill({ tn_order: GUEST_ORDER });
    expect(await failing(new FetchError("Not Found", "Not Found", 404))).toBeNull();
  });

  it("without an order cookie: nothing is claimed, and nothing is asked", async () => {
    fill({});
    retrieveOrder.mockClear();
    expect(await getPlacedOrder()).toBeNull();
    expect(retrieveOrder).not.toHaveBeenCalled();
  });

  it("the page's own question: waiting while there is no answer, ready once the order or nothing shows", async () => {
    const { placedOrderState } = await import("../src/lib/actions/placed-order.ts");
    fill({ tn_order: GUEST_ORDER });
    retrieveOrder.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await placedOrderState()).toBe("waiting");
    // A failure that is not an outage is no reason to load the page into an error.
    retrieveOrder.mockRejectedValueOnce(new FetchError("Bad Request", "Bad Request", 400));
    expect(await placedOrderState()).toBe("waiting");
    expect(await placedOrderState()).toBe("ready");
    retrieveOrder.mockRejectedValueOnce(new FetchError("Not Found", "Not Found", 404));
    expect(await placedOrderState()).toBe("ready");
  });

  it("another refusal is still an error", async () => {
    fill({ tn_order: GUEST_ORDER });
    await expect(failing(new FetchError("Bad Request", "Bad Request", 400))).rejects.toThrow(
      "Bad Request",
    );
  });
});

describe("placing the order (back from the gateway)", () => {
  it("signed in: tied to the session, which goes on", async () => {
    fill(PRIVATE);
    customer = { id: "cus_1" };
    expect(await redirected(confirmPayment("en"))).toBe("/order-confirmed");
    expect(Object.fromEntries(jar)).toEqual({
      ...KEPT,
      tn_auth: "jwt",
      tn_signed_in: "1",
      tn_order: OWN_ORDER,
    });
  });

  it("guest: not tied to a session", async () => {
    fill({ tn_cart: "cart_1", tn_pay: "delivery" });
    expect(await redirected(confirmPayment("en"))).toBe("/order-confirmed");
    expect(Object.fromEntries(jar)).toEqual({ ...KEPT, tn_order: GUEST_ORDER });
  });

  it("session ended while paying: the shopper still sees the order, also after the login page", async () => {
    fill(PRIVATE);
    expect(await redirected(confirmPayment("en"))).toBe("/order-confirmed");
    expect(Object.fromEntries(jar)).toEqual({ ...KEPT, tn_order: GUEST_ORDER });
    expect(await getPlacedOrder()).not.toBeNull();
  });
});

describe("signing in", () => {
  const login = () => {
    const form = new FormData();
    form.set("identifier", "01712345678");
    form.set("password", `${"x".repeat(9)}1`);
    return redirected(signIn({ status: "idle" }, form));
  };

  it("just after ordering as a guest keeps the confirmation", async () => {
    fill({ tn_order: GUEST_ORDER });
    await login();
    expect(jar.get("tn_order")).toBe(GUEST_ORDER);
  });

  it.each([OWN_ORDER, `${GUEST_ORDER}:returned`])("drops a customer's order %#", async (o) => {
    fill({ tn_order: o });
    await login();
    expect(jar.has("tn_order")).toBe(false);
  });
});
