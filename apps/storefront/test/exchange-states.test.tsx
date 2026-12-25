import { NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import bn from "../messages/bn.json";
import en from "../messages/en.json";
import { ExchangeStates } from "../src/components/track/ExchangeStates.tsx";
import { formats } from "../src/i18n/formats.ts";
import { lineInExchanges, parcelText, type Exchange, type Shipment } from "../src/lib/orders.ts";

// The exchange as the customer reads it (issue 2098). The pages: e2e track-order and account specs.

const T = "2026-12-20T06:00:00.000Z";
const exchange = (over: Partial<Exchange> = {}): Exchange => ({
  type: "exchange",
  begun_at: T,
  replacement: [{ quantity: 1 }],
  to_return: [{ quantity: 1, received: 0 }],
  parcels: [],
  waiting: 1,
  pickup: false,
  pickup_ready: false,
  ...over,
});
const render = (locale: "en" | "bn", over: Partial<Exchange> = {}) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      formats,
      messages: (locale === "bn" ? bn : en) as unknown as typeof en,
      children: createElement(ExchangeStates, { locale, exchanges: [exchange(over)] }),
    }),
  );

describe("ExchangeStates", () => {
  it("one product: no number in the sentence; nothing about money", () => {
    expect(render("en")).toContain("Please return the product you are exchanging.");
    expect(render("en")).toContain("Replacement: 1 product<");
    expect(render("bn")).toContain("যে পণ্যটি বদলাচ্ছেন, সেটি ফেরত দিন।");
    for (const l of ["en", "bn"] as const) {
      expect(render(l)).not.toMatch(/refund|money|৳|রিফান্ড|টাকা|[০-৯]/i);
    }
  });

  it("a claim says that the shop replaces it", () => {
    expect(render("en", { type: "claim" })).toMatch(
      /Replacement, .*Please return the product we are replacing\./,
    );
    expect(render("bn", { type: "claim" })).toContain("যে পণ্যটি আমরা বদলে দিচ্ছি, সেটি ফেরত দিন।");
  });

  it("asks only for what has not come back, and for nothing when nothing has to", () => {
    const html = render("en", { to_return: [{ quantity: 3, received: 1 }] });
    expect(html).toContain("Please return the 2 products you are exchanging.");
    expect(html).toContain("We have received 1 of the 3 products to be returned.");
    expect(render("en", { to_return: [] })).not.toMatch(/return/i);
  });

  it("the state of a parcel", () => {
    const p = (over: Partial<Shipment>) =>
      parcelText({
        courier: null,
        tracking_number: null,
        tracking_url: null,
        shipped_at: T,
        delivered_at: null,
        ...over,
      });
    expect(p({})).toBe("courier");
    expect(p({ own_delivery: true })).toBe("ownDelivery");
    expect(p({ own_delivery: true, delivered_at: T })).toBe("delivered");
    expect(p({ shipped_at: null, delivered_at: T })).toBe("collected");
  });

  it("what our team entered about the replacement's parcel (issue 483)", () => {
    const parcel = {
      courier: null,
      tracking_number: null,
      tracking_url: null,
      own_delivery: true,
      shipped_at: T,
      delivered_at: null,
      events: [{ status: "out_for_delivery", at: T, branch: null, note: "Call first" }],
    };
    const html = render("en", { parcels: [parcel], waiting: 0 });
    expect(html).toContain("Updates from our team");
    expect(html).toContain("Call first");
    expect(render("bn", { parcels: [parcel], waiting: 0 })).toContain("আমাদের টিমের দেওয়া আপডেট");
    expect(render("en", { parcels: [{ ...parcel, events: [] }] })).not.toContain("parcel-events");
  });

  it("marks the order's lines; an answer without exchanges marks none", () => {
    const e = exchange({
      replacement: [{ item_id: "new", quantity: 1 }],
      to_return: [{ item_id: "old", quantity: 2, received: 1 }],
    });
    expect(lineInExchanges("new", [e])).toEqual({ replacement: true, toReturn: 0 });
    expect(lineInExchanges("old", [e])).toEqual({ replacement: false, toReturn: 1 });
    expect(lineInExchanges("old", undefined)).toEqual({ replacement: false, toReturn: 0 });
  });
});
