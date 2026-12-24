import { describe, expect, it } from "vitest";
import type { CartView } from "../src/lib/cart-view.ts";
import { parseSeen, priceChanges, shownNow, type SeenPrices } from "../src/lib/checkout-price.ts";

const cart = (unitPrice: number, shipping: number, discount = 0) =>
  ({
    subtotal: unitPrice * 2 - discount,
    discount,
    shipping,
    items: [{ id: "l1", title: "Camera", unitPrice, quantity: 2 }],
  }) as unknown as CartView;
const seen: SeenPrices = {
  items_total: 5000,
  lines: { l1: 2500 },
  option: "so_dhaka",
  delivery: 60,
  payment: "cod",
  total: 5060,
};
const now = { cart: cart(2500, 60), option: "so_dhaka", payment: "cod", feePercent: 0 };

describe("priceChanges", () => {
  it("nothing changed", () => {
    expect(priceChanges(seen, null, now)).toBeNull();
  });

  it("price up and down", () => {
    expect(priceChanges(seen, null, { ...now, cart: cart(2600, 60) })).toEqual({
      lines: [{ title: "Camera", from: 2500, to: 2600 }],
      was: 5060,
      lower: false,
    });
    expect(priceChanges(seen, null, { ...now, cart: cart(2400, 60) })).toMatchObject({
      lower: true,
    });
  });

  it("another delivery charge for the same choice is a change", () => {
    expect(priceChanges(seen, null, { ...now, cart: cart(2500, 80) })).toEqual({
      lines: [],
      delivery: { from: 60, to: 80 },
      was: 5060,
      lower: false,
    });
    // Cheaper products, but delivery is not free any more: no good news.
    const free = { ...seen, delivery: 0, total: 5000 };
    expect(priceChanges(free, null, { ...now, cart: cart(2490, 60) })).toMatchObject({
      delivery: { from: 0, to: 60 },
      lower: false,
    });
  });

  it("a charge the page had not shown yet is no change, and no old total is claimed", () => {
    const early = { ...seen, option: null, delivery: null, total: 5000 };
    expect(priceChanges(early, null, now)).toBeNull();
    expect(priceChanges({ ...seen, option: "so_outside", delivery: 120 }, null, now)).toBeNull();
    const up = priceChanges(early, null, { ...now, cart: cart(2600, 60) });
    expect(up?.lines).toHaveLength(1);
    expect(up).not.toHaveProperty("was");
  });

  it("a new payment fee counts for the method the page showed only", () => {
    expect(priceChanges(seen, null, { ...now, feePercent: 2 })).toMatchObject({ was: 5060 });
    expect(priceChanges(seen, null, { ...now, payment: "bkash", feePercent: 2 })).toBeNull();
  });

  it("a coupon that went, and a page that did not say what it showed", () => {
    const answer = {
      changes: [{ title: "Camera", from: 2500, to: 2400 }],
      items_total: { from: 4500, to: 4800 },
      coupon_removed: "BIG",
    };
    expect(priceChanges(null, answer, { ...now, cart: cart(2400, 60) })).toEqual({
      lines: answer.changes,
      coupon: "BIG",
      lower: false,
    });
    expect(priceChanges(null, null, now)).toBeNull();
  });

  // A package's installation (issue 2106): in no total, and still confirmed when it changes.
  const PKG = "pkg_0123456789abcdef";
  const label = { en: "CCTV package", bn: "সিসিটিভি প্যাকেজ" };
  const withPackage = (installAmount?: number | null) => {
    const c = cart(2500, 60);
    const pkg = { id: PKG, role: "camera", label, edit: "", install: "band", installAmount };
    return { ...c, items: c.items.map((i) => ({ ...i, pkg })) } as CartView;
  };

  it("an installation amount that is another one now, with the total unchanged", () => {
    const told = { ...seen, installations: { [PKG]: 1000 } };
    expect(priceChanges(told, null, { ...now, cart: withPackage(1000) })).toBeNull();
    expect(priceChanges(told, null, { ...now, cart: withPackage(2500) })).toEqual({
      lines: [],
      installations: [{ label, from: 1000, to: 2500, mode: "band" }],
      lower: false,
    });
    // "Lower" is about the order's total: a lower installation alone is told as a change.
    expect(priceChanges(told, null, { ...now, cart: withPackage(800) })).toMatchObject({
      lower: false,
    });
    expect(priceChanges(told, null, { ...now, cart: withPackage(null) })).toEqual({
      lines: [],
      installations: [{ label, from: 1000, to: null, mode: "band" }],
      lower: false,
    });
    // The page showed none (a cart from before the amount was kept).
    expect(
      priceChanges({ ...seen, installations: { [PKG]: null } }, null, {
        ...now,
        cart: withPackage(1000),
      }),
    ).toMatchObject({ installations: [{ label, from: null, to: 1000 }], lower: false });
  });

  it("a page that did not say what it showed takes the backend's word", () => {
    const answer = {
      changes: [],
      items_total: { from: 5000, to: 5000 },
      installations: [{ package_id: PKG, label, to: 1000, mode: "band" }],
    };
    expect(priceChanges(null, answer, { ...now, cart: withPackage(1000) })).toEqual({
      lines: [],
      installations: [{ label, to: 1000, mode: "band" }],
      lower: false,
    });
  });
});

describe("shownNow", () => {
  // The option list says 60; the promotion on the cart makes it something else.
  it.each([
    ["delivery free by a promotion", cart(2500, 0), 0],
    ["delivery at half price", cart(2500, 30), 0],
    ["and a coupon in paisa", cart(2500, 30.5, 250.25), 0],
    ["and a payment fee", cart(2500, 30, 250), 2.5],
  ])("%s: one notice, and none for what it showed", (_, now_cart, feePercent) => {
    const after = { ...now, cart: now_cart, feePercent };
    expect(priceChanges(seen, null, after)).not.toBeNull();
    const shown = parseSeen(JSON.stringify(shownNow(after)));
    expect(priceChanges(shown, null, after)).toBeNull();
    // The promotion ends: a new difference, asked again.
    expect(priceChanges(shown, null, { ...after, cart: cart(2500, 60) })?.lower).toBe(false);
  });
});

describe("parseSeen", () => {
  it("reads its own form field", () => {
    expect(parseSeen(JSON.stringify(seen))).toEqual(seen);
  });
  it.each([
    undefined,
    null,
    "",
    "{",
    "null",
    "[]",
    "7",
    '{"items_total":"5"}',
    '{"items_total":5,"total":5,"lines":[]}',
    '{"items_total":5,"total":5,"lines":{"a":"1"}}',
  ])("%s is not told", (raw) => {
    expect(parseSeen(raw)).toBeNull();
  });
});
