import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The coupon server actions (issue 912) against a stubbed backend: only the code is sent, with
// the shopper's IP; the backend's refusal becomes the reason the field shows.

let cartCookie: string | undefined;
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
  cookies: async () => ({
    get: (name: string) => (name === "tn_cart" && cartCookie ? { value: cartCookie } : undefined),
  }),
}));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));
const refresh = vi.fn();
vi.mock("next/cache", () => ({
  refresh: () => refresh(),
  unstable_cache: <T>(fn: T) => fn,
}));

let calls: { method: string; path: string; body: unknown; headers: Headers }[] = [];
let answer: { status: number; body: unknown } = { status: 200, body: {} };

beforeEach(() => {
  process.env.MEDUSA_BACKEND_URL = "http://backend.test";
  process.env.MEDUSA_PUBLISHABLE_KEY = "pk_test";
  cartCookie = "cart_1";
  calls = [];
  refresh.mockClear();
  answer = { status: 200, body: { coupon: { code: "SAVE10" } } };
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    calls.push({
      method: init?.method ?? "GET",
      path: new URL(String(input)).pathname,
      body: init?.body ? JSON.parse(String(init.body)) : null,
      headers: new Headers(init?.headers),
    });
    return new Response(JSON.stringify(answer.body), {
      status: answer.status,
      headers: { "content-type": "application/json" },
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { applyCoupon, removeCoupon } = await import("../src/lib/actions/cart.ts");

describe("applyCoupon", () => {
  it("sends the trimmed code only, as the shopper, and re-renders on success", async () => {
    expect(await applyCoupon("  save10 ")).toEqual({ status: "idle" });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call).toMatchObject({
      method: "POST",
      path: "/store/carts/cart_1/coupon",
      body: { code: "save10" },
    });
    expect(call!.headers.get("x-publishable-api-key")).toBe("pk_test");
    expect(call!.headers.get("x-forwarded-for")).toBe("203.0.113.9");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["coupon_invalid", "invalid"],
    ["coupon_expired", "expired"],
    ["coupon_not_applicable", "notApplicable"],
    ["coupon_buy_get", "buyGet"],
    ["coupon_login", "login"],
    ["coupon_quotation", "quotation"],
    ["coupon_already_applied", "notApplicable"],
  ])("a refused code (%s) gives the reason %s and no re-render", async (code, reason) => {
    answer = { status: 400, body: { type: "invalid_data", code, message: "no" } };
    expect(await applyCoupon("X")).toMatchObject({ status: "error", reason });
    expect(refresh).not.toHaveBeenCalled();
  });

  it("minimum order: the reason carries the backend's amount", async () => {
    answer = { status: 400, body: { code: "coupon_min_spend", minimum: 5000 } };
    expect(await applyCoupon("BIG")).toMatchObject({
      status: "error",
      reason: "minimum",
      minimum: 5000,
    });
  });

  it("rate limited (429) and anything unexpected are told apart from a wrong code", async () => {
    answer = { status: 429, body: { type: "too_many_requests" } };
    expect(await applyCoupon("X")).toMatchObject({ status: "error", reason: "rate" });
    for (const other of [
      { status: 500, body: {} },
      { status: 404, body: { type: "not_found" } },
      { status: 400, body: { type: "invalid_data", message: "Invalid request" } },
    ]) {
      answer = other;
      expect(await applyCoupon("X")).toMatchObject({ status: "error", reason: "failed" });
    }
  });

  it("an empty or oversized code, or no cart, never reaches the backend", async () => {
    expect(await applyCoupon("   ")).toMatchObject({ status: "error", reason: "invalid" });
    expect(await applyCoupon("x".repeat(65))).toMatchObject({ status: "error", reason: "invalid" });
    cartCookie = undefined;
    expect(await applyCoupon("SAVE10")).toMatchObject({ status: "error", reason: "failed" });
    expect(calls).toHaveLength(0);
  });
});

describe("removeCoupon", () => {
  it("deletes the cart's coupon with no body and re-renders", async () => {
    answer = { status: 200, body: { coupon: null } };
    expect(await removeCoupon()).toEqual({ status: "idle" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: "DELETE",
      path: "/store/carts/cart_1/coupon",
      body: null,
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
