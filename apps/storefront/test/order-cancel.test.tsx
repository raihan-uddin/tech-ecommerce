import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { CancelOrder } from "../src/components/account/CancelOrder.tsx";
import { CANCEL_REASON_MAX, cancelReason, cancelResultOf } from "../src/lib/order-cancel.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: () => {} }),
  usePathname: () => "/account/orders/order_1",
}));

// Customer self-cancel (issue 1554): the backend's answers as the storefront reads them, and the
// button in both languages. The dialog and its states are covered end to end (account.spec.ts,
// track-order.spec.ts).

const res = (status: number, body: unknown = {}, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

describe("cancelResultOf", () => {
  it("maps 200, 404, 409 (with its reason), 429 and anything else", async () => {
    expect(await cancelResultOf(res(200, { order: { id: "o", status: "canceled" } }))).toEqual({
      status: "cancelled",
    });
    expect(await cancelResultOf(res(404))).toEqual({ status: "notFound" });
    for (const reason of ["packed", "canceled", "paid_online", "change_open"] as const) {
      expect(await cancelResultOf(res(409, { code: "order_not_cancellable", reason }))).toEqual({
        status: "refused",
        reason,
      });
    }
    expect(await cancelResultOf(res(409, { reason: "other" }))).toEqual({ status: "error" });
    expect(await cancelResultOf(res(429, {}, { "retry-after": "600" }))).toEqual({
      status: "rate",
      minutes: 10,
    });
    expect(await cancelResultOf(res(500))).toEqual({ status: "error" });
  });
});

describe("cancelReason", () => {
  it("trims, caps the length and sends null for nothing", () => {
    expect(cancelReason("  ordered twice ")).toBe("ordered twice");
    expect(cancelReason("   ")).toBeNull();
    expect(cancelReason(5)).toBeNull();
    expect(cancelReason("x".repeat(CANCEL_REASON_MAX + 20))).toHaveLength(CANCEL_REASON_MAX);
  });
});

describe("CancelOrder", () => {
  const render = (locale: "en" | "bn") =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, {
        locale,
        messages: { cancelOrder: (locale === "bn" ? bn : en).cancelOrder },
        children: createElement(CancelOrder, {
          number: 1042,
          cancel: async () => ({ status: "cancelled" as const }),
        }),
      }),
    );

  it("shows only the button until it is pressed, in English and Bangla", () => {
    const html = render("en");
    expect(html).toContain(">Cancel order<");
    expect(html).not.toContain(`role="dialog"`);
    expect(render("bn")).toContain(">অর্ডার বাতিল করুন<");
  });

  it("every message has its Bangla twin", () => {
    expect(Object.keys(bn.cancelOrder).sort()).toEqual(Object.keys(en.cancelOrder).sort());
  });
});
