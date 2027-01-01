import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { CheckoutForm } from "../src/components/checkout/CheckoutForm.tsx";
import type { PlaceOrderState } from "../src/lib/actions/checkout.ts";
import type { PaymentOption } from "../src/lib/checkout-data.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

/** What the server answered to a form sent without JavaScript: the page is rendered with it. */
let answer: PlaceOrderState = { status: "idle" };
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useActionState: () => [answer, () => {}, false],
}));
vi.mock("../src/i18n/navigation.ts", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
}));
vi.mock("../src/lib/actions/checkout.ts", () => ({
  placeOrder: async () => ({ status: "idle" }),
}));

const option = (code: PaymentOption["code"], name: string): PaymentOption => ({
  code,
  name,
  districts: [],
  feePercent: 0,
});
const cod = option("cod", "Cash on Delivery");
const bkash = option("bkash", "bKash wallet");

/** The checkout as the server renders it, back from bKash or on any other visit (issue 2265). */
const checkout = (
  failed: boolean,
  methods = [cod, bkash],
  locale: "en" | "bn" = "en",
  about: { amount?: number; reason?: "cancelled" | "failed" } = {},
) => {
  const msgs = locale === "bn" ? bn : en;
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: { checkout: msgs.checkout, cart: msgs.cart, error: msgs.error },
      children: createElement(CheckoutForm, {
        locale,
        items: [],
        count: 1,
        subtotal: 3200,
        delivery: {
          inside: { id: "so_1", name: "Dhaka", code: "delivery-dhaka", pickup: false, amount: 60 },
          outside: undefined,
        },
        pickups: [],
        pickupAddress: undefined,
        payment: { delivery: methods, pickup: [] },
        legalPages: { terms: true, refund: true, privacy: true },
        defaults: {
          name: "",
          phone: "",
          email: "",
          payment: "bkash",
          // The cart went to the gateway with it: the total has the delivery fee.
          address: { division: "dhaka", district: "dhaka", area: "", line: "" },
        },
        paymentFailed: failed ? { code: "bkash", amount: 3260, ...about } : undefined,
      }),
    }),
  );
};
/** The submit buttons in the accent look, by their text. */
const mainButtons = (html: string) =>
  [...html.matchAll(/<button\b[^>]*type="submit"[^>]*>.*?<\/button>/gs)]
    .filter(([b]) => b.includes("bg-brand-accent"))
    .map(([b]) => b.replace(/<[^>]+>/g, ""));
const termsBox = (html: string) => /<input[^>]*name="terms"[^>]*>/.exec(html)![0];

describe("checkout after a failed payment (issue 2265)", () => {
  it("names the method as the shop calls it, and the amount", () => {
    expect(checkout(true)).toContain(
      "Your payment of ৳3,260 (bKash wallet) did not go through or was cancelled. Your cart is saved",
    );
    expect(checkout(true, [cod, option("bkash", "bKash")], "bn")).toContain(
      "আপনার ৳3,260-এর পেমেন্টটি (bKash) সফল হয়নি অথবা বাতিল হয়েছে।",
    );
  });

  it.each([
    [
      "cancelled",
      ["Payment cancelled", "You cancelled your payment of ৳3,260 (bKash wallet). Your cart"],
      ["পেমেন্ট বাতিল হয়েছে", "আপনি ৳3,260-এর পেমেন্টটি (bKash wallet) বাতিল করেছেন। আপনার কার্ট"],
    ],
    [
      "failed",
      ["Payment failed", "Your payment of ৳3,260 (bKash wallet) did not go through. Your cart"],
      ["পেমেন্ট ব্যর্থ হয়েছে", "আপনার ৳3,260-এর পেমেন্টটি (bKash wallet) সফল হয়নি। আপনার কার্ট"],
    ],
  ] as const)("%s: says that, and not the other (issue 2267)", (reason, inEn, inBn) => {
    for (const text of inEn) expect(checkout(true, undefined, "en", { reason })).toContain(text);
    for (const text of inBn) expect(checkout(true, undefined, "bn", { reason })).toContain(text);
  });

  it("the cart costs something else by now: the old amount is not named (issue 2267)", () => {
    const html = (locale: "en" | "bn", reason?: "cancelled" | "failed") =>
      checkout(true, undefined, locale, { amount: 3000, ...(reason && { reason }) });
    expect(html("en")).toContain(
      "Your payment (bKash wallet) did not go through or was cancelled.",
    );
    expect(html("en", "failed")).toContain("Your payment (bKash wallet) did not go through.");
    expect(html("en", "cancelled")).toContain("You cancelled your payment (bKash wallet).");
    expect(html("bn")).toContain("আপনার পেমেন্টটি (bKash wallet) সফল হয়নি অথবা বাতিল হয়েছে।");
    expect(html("bn", "failed")).toContain("আপনার পেমেন্টটি (bKash wallet) সফল হয়নি।");
    expect(html("bn", "cancelled")).toContain("আপনি পেমেন্টটি (bKash wallet) বাতিল করেছেন।");
    expect(html("en")).not.toContain("৳3,000");
  });

  it("the method has a payment fee: the amount is the one with the fee (issue 2267)", () => {
    // 1.85% of ৳3,260, rounded up: ৳61.
    const methods = [cod, { ...bkash, feePercent: 1.85 }];
    const html = checkout(true, methods, "en", { amount: 3321 });
    expect(html).toContain("Payment fee (1.85%)");
    expect(html).toContain("Your payment of ৳3,321 (bKash wallet) did not go through");
    // Without the fee it is not what Retry Payment charges.
    expect(checkout(true, methods)).toContain("Your payment (bKash wallet) did not go through");
  });

  it("keeps the agreement, so Retry Payment is not refused for it", () => {
    expect(termsBox(checkout(true))).toContain('checked=""');
    expect(termsBox(checkout(false))).not.toContain('checked=""');
  });

  it("sent without the agreement and refused for it: the box comes back unticked", () => {
    answer = { status: "invalid", errors: { terms: "required" } };
    const html = checkout(true);
    answer = { status: "invalid", errors: { phone: "invalid" } };
    const other = checkout(true);
    answer = { status: "idle" };
    expect(html).toContain("Please accept the terms to place your order.");
    expect(termsBox(html)).not.toContain('checked=""');
    expect(termsBox(other)).toContain('checked=""');
  });

  it("has one main button: Retry Payment; without the card it is Place Order", () => {
    expect(mainButtons(checkout(true))).toEqual(["Retry Payment"]);
    // Desktop and the phones' sticky bar: one of them is on screen.
    expect(mainButtons(checkout(false))).toEqual(["Place Order", "Place Order"]);
    expect(checkout(false)).not.toContain("Payment failed");
  });

  it("offers no Retry when the method is not offered any more: it would order another way", () => {
    const html = checkout(true, [cod]);
    expect(html).toContain("Your payment of ৳3,260 (bKash) did not go through");
    expect(html).not.toContain("Retry Payment<");
    expect(html).toContain("Change Payment Method");
    expect(mainButtons(html)).toEqual(["Place Order", "Place Order"]);
  });
});
