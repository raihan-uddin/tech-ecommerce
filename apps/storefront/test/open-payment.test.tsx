import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import bn from "../messages/bn.json";
import en from "../messages/en.json";
import type { OpenPaymentAnswer } from "../src/lib/checkout-data.ts";

// What the shopper may do about an open payment, by what the gateway said (issues 1887, 1999).

vi.mock("../src/lib/actions/checkout.ts", () => ({
  cancelPayment: async () => ({ status: "idle" }),
  leavePaidCart: async () => undefined,
}));
const { OpenPayment } = await import("../src/components/checkout/OpenPayment.tsx");

const URL = "https://sandbox.payment.bkash.com/pay";
const page = (asked: OpenPaymentAnswer, locale: "en" | "bn" = "en") =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={locale === "en" ? en : bn}>
      <OpenPayment locale={locale} asked={asked} url={URL} phone="01700-000000" />
    </NextIntlClientProvider>,
  );

describe("an open payment", () => {
  it.each([
    ["open", true, true],
    ["settled", false, true],
    ["unknown", false, true],
    ["held", false, true],
    ["returned", false, false],
  ] as const)("%s: link to pay %s, to check %s, always to cancel", (asked, pay, check) => {
    const html = page(asked);
    expect(html.includes(URL)).toBe(pay);
    expect(html.includes(en.checkout.openCheck)).toBe(check);
    expect(html).toContain(en.checkout.openCancel);
    expect(html.includes(en.checkout.openUnsure)).toBe(asked === "unknown");
  });

  it.each([
    ["en", en],
    ["bn", bn],
  ] as const)("%s, settled by staff: no order is promised", (locale, { checkout }) => {
    const html = page("returned", locale);
    expect(html).toContain(checkout.openReturnedTitle);
    expect(html).toContain(checkout.openReturned);
    expect(html).toContain("01700-000000");
    expect(html).not.toContain(checkout.openText);
  });
});
