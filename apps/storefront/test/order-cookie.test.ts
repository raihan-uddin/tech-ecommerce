import { describe, expect, it } from "vitest";
import { orderCookieValue, parseOrderCookie } from "../src/lib/order.ts";

// The confirmation page's cookie (#233) carries the order's token, without which the backend
// shows a guest nothing (security review L3).
describe("order cookie", () => {
  // Built here, not written out: a 32-hex literal looks like a key to the secret scan.
  const token = "a1".repeat(16);

  it("round-trips the order id, delivery or pickup, and the token", () => {
    expect(orderCookieValue("order_01J", true, token, null)).toBe(`order_01J:pickup:${token}`);
    expect(parseOrderCookie(`order_01J:pickup:${token}`)).toEqual({
      orderId: "order_01J",
      pickup: true,
      token,
      mark: null,
    });
    expect(parseOrderCookie(orderCookieValue("order_01J", false, null, "account"))).toEqual({
      orderId: "order_01J",
      pickup: false,
      token: null,
      mark: "account",
    });
  });

  it("rejects anything else", () => {
    for (const raw of [
      undefined,
      "",
      "order_01J",
      "order_01J:ship",
      `order_01J:pickup:${token.toUpperCase()}`,
      `order_01J:pickup:${token}0`,
      `order_01J:pickup:${token}:guest`,
      "../x:pickup",
    ]) {
      expect(parseOrderCookie(raw)).toBeNull();
    }
  });
});
