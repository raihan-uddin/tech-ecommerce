import { cartAccess, isOldGuestOrder, moneyHeld, paymentsHeld, RETURN_MS } from "../cart-owner";

const now = Date.parse("2026-12-24T10:00:00Z");
const session = (provider_id: string, status: string, age = 0) => ({
  id: "payses_1",
  provider_id,
  status,
  created_at: new Date(now - age).toISOString(),
});
const cart = (sessions: ReturnType<typeof session>[] = [], extra = {}) => ({
  id: "cart_1",
  customer: { id: "cus_a", has_account: true },
  payment_collection: { payment_sessions: sessions },
  ...extra,
});
const access = (c: Parameters<typeof cartAccess>[0], actor?: string) => {
  const r = cartAccess(c, actor, now);
  return [r.access, r.showOrder];
};

describe("money of an earlier payment without an order", () => {
  const paid = { provider_id: "pp_bkash_default", captures: [{ amount: 500 }] };
  const held = (payment: object, status = "pending") =>
    moneyHeld({
      payment_collection: {
        payment_sessions: [session("pp_bkash_default", status)],
        payments: [{ ...paid, ...payment }],
      },
    });

  it("is held until all of it is refunded", () => {
    expect(held({})).toBe(true);
    expect(held({ refunds: [{ amount: 200, status: "succeeded" }] })).toBe(true);
    expect(held({ refunds: [{ amount: 500, status: "pending" }] })).toBe(true);
    expect(
      held({
        refunds: [
          { amount: 200, status: "succeeded" },
          { amount: 300, status: "succeeded" },
        ],
      }),
    ).toBe(false);
  });

  it("refunded in parts, to the paisa", () => {
    const captures = [{ amount: 500.3 }];
    const refunds = (last: number) =>
      [200.1, last].map((amount) => ({ amount, status: "succeeded" }));
    expect(held({ captures, refunds: refunds(300.2) })).toBe(false);
    expect(held({ captures, refunds: refunds(300.19) })).toBe(true);
  });

  it("not with the paid session still there, or without a gateway", () => {
    expect(held({}, "authorized")).toBe(false);
    expect(held({ provider_id: "pp_system_default" })).toBe(false);
    expect(held({ captures: [] })).toBe(false);
  });

  it("another shopper gets no new cart with the same products", () => {
    const old = cart([], { payment_collection: { payments: [paid] } });
    expect(cartAccess(old, "cus_b", now)).toEqual({
      access: "paying",
      mayComplete: false,
      showOrder: false,
    });
  });
});

describe("whose cart is it", () => {
  it("a registered customer's cart is theirs alone; a guest's belongs to whoever has the id", () => {
    expect(access(cart(), "cus_a")).toEqual(["own", true]);
    expect(access(cart(), "cus_b")).toEqual(["other", false]);
    expect(access(cart())).toEqual(["other", false]);
    expect(access({ id: "cart_1", customer: null })).toEqual(["own", true]);
    expect(
      access({ id: "cart_1", customer: { id: "cus_g", has_account: false } }, "cus_b"),
    ).toEqual(["own", true]);
  });

  it("a guest's order is old after 24 hours; a registered customer's never", () => {
    const done = (hours: number, extra = {}) => ({
      ...cart([], { customer: null, ...extra }),
      completed_at: new Date(now - hours * 3_600_000).toISOString(),
    });
    expect(isOldGuestOrder(done(23.9), now)).toBe(false);
    expect(isOldGuestOrder(done(24), now)).toBe(true);
    expect(isOldGuestOrder(done(99, { customer: { id: "c", has_account: false } }), now)).toBe(
      true,
    );
    expect(isOldGuestOrder(done(99, { customer: { id: "c", has_account: true } }), now)).toBe(
      false,
    );
    expect(isOldGuestOrder(cart([], { customer: null }), now)).toBe(false);
  });

  it.each(["pending", "requires_more", "pending_authorization", "authorized", "captured"])(
    "a gateway payment that is %s keeps the cart",
    (status) => {
      expect(access(cart([session("pp_bkash_default", status)]))).toEqual(["paying", true]);
      expect(access(cart([session("pp_bkash_default", status)]), "cus_b")).toEqual([
        "paying",
        false,
      ]);
    },
  );

  it.each([
    session("pp_bkash_default", "error"),
    session("pp_sslcommerz_default", "canceled"),
    session("pp_system_default", "pending"),
    session("pp_showroom_default", "pending"),
  ])("no money is in $provider_id $status", (s) => {
    expect(access(cart([s]))).toEqual(["other", false]);
  });

  it("a payment nobody finished holds the cart for an hour; one that was taken holds it for good", () => {
    const at = (status: string, age: number) =>
      cartAccess(cart([session("pp_sslcommerz_default", status, age)]), undefined, now);
    expect(at("pending", RETURN_MS - 1)).toEqual({
      access: "paying",
      mayComplete: true,
      showOrder: true,
    });
    expect(at("pending", RETURN_MS)).toEqual({
      access: "other",
      mayComplete: true,
      showOrder: false,
    });
    expect(at("captured", RETURN_MS)).toMatchObject({ access: "paying", mayComplete: true });
    expect(at("error", 0)).toMatchObject({ access: "other", mayComplete: false });
  });

  it("the order is shown for an hour after the payment started", () => {
    const paid = (age: number) => [session("pp_sslcommerz_default", "authorized", age)];
    const completed_at = new Date(now);
    expect(access(cart(paid(RETURN_MS - 1), { completed_at }))).toEqual(["paying", true]);
    expect(access(cart(paid(RETURN_MS), { completed_at }))).toEqual(["paid", false]);
    expect(access(cart([], { completed_at }))).toEqual(["gone", false]);
  });
});

describe("online money of a cart", () => {
  const held = (...s: ReturnType<typeof session>[]) => paymentsHeld(s, now);
  it("tells a payment that was taken from one that was started a moment ago", () => {
    expect(held()).toEqual({ taken: false, recent: false });
    expect(held(session("pp_bkash_default", "pending"))).toEqual({ taken: false, recent: true });
    expect(held(session("pp_bkash_default", "pending", RETURN_MS))).toEqual({
      taken: false,
      recent: false,
    });
    expect(held(session("pp_bkash_default", "captured", RETURN_MS))).toEqual({
      taken: true,
      recent: false,
    });
  });

  it("ignores a payment that failed and a method without a gateway", () => {
    expect(
      held(session("pp_bkash_default", "error"), session("pp_system_default", "pending")),
    ).toEqual({ taken: false, recent: false });
  });
});
