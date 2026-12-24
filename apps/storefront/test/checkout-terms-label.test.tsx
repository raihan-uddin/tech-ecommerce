import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { CheckoutForm } from "../src/components/checkout/CheckoutForm.tsx";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

vi.mock("../src/i18n/navigation.ts", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) =>
    createElement("a", { href, ...rest }, children),
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));
vi.mock("../src/lib/actions/checkout.ts", () => ({
  placeOrder: async () => ({ status: "idle" }),
}));

type Legal = Parameters<typeof CheckoutForm>[0]["legalPages"];

const line = {
  id: "li_mouse",
  variantId: "v_mouse",
  productId: "p_mouse",
  title: "USB Mouse",
  unitPrice: 500,
  quantity: 1,
  total: 500,
};

/** The terms checkbox's label, rendered on the server (issue 1549). */
const termsLabel = (legalPages: Legal, locale: "en" | "bn" = "en") => {
  const msgs = locale === "bn" ? bn : en;
  const html = renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: { checkout: msgs.checkout, cart: msgs.cart, error: msgs.error },
      children: createElement(CheckoutForm, {
        locale,
        items: [line],
        count: 1,
        subtotal: 500,
        delivery: undefined,
        pickups: [],
        pickupAddress: undefined,
        payment: { delivery: [], pickup: [] },
        legalPages,
        installationPhone: msgs.builder.installationPhone,
      }),
    }),
  );
  const at = html.indexOf('name="terms"');
  const start = html.lastIndexOf("<label", at);
  return html.slice(start, html.indexOf("</label>", at) + "</label>".length);
};

const links = (html: string) => [...html.matchAll(/<a\b[^>]*>/g)].map((m) => m[0]);
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&");

describe("checkout terms checkbox (issue 1549)", () => {
  it("leaves out a missing page with its wording", () => {
    const html = termsLabel({ terms: true, refund: false, privacy: true });
    expect(links(html)).toHaveLength(2);
    expect(text(html)).toContain("I agree to the Terms & Privacy policies");
    expect(html).not.toContain("Refund");
  });

  it("links all three, the refund one to the warranty section, each in a new tab", () => {
    const html = termsLabel({ terms: true, refund: true, privacy: true });
    const anchors = links(html);
    expect(anchors).toHaveLength(3);
    expect(text(html)).toContain("I agree to the Terms, Refund & Privacy policies");
    expect(anchors[1]).toContain('href="/warranty#refund"');
    for (const a of anchors) {
      expect(a).toContain('target="_blank"');
      expect(a).toMatch(/rel="[^"]*noopener/);
    }
  });

  it("names the three in বাংলা", () => {
    const html = termsLabel({ terms: true, refund: true, privacy: true }, "bn");
    expect(links(html)).toHaveLength(3);
    expect(text(html)).toContain("আমি শর্তাবলি, রিফান্ড নীতি ও গোপনীয়তা নীতি মেনে নিচ্ছি");
  });

  it.each(["en", "bn"] as const)("%s: an unpublished page keeps its words, no link", (locale) => {
    const all = termsLabel({ terms: true, refund: true, privacy: true }, locale);
    const html = termsLabel({ terms: "words", refund: true, privacy: "words" }, locale);
    expect(text(html)).toBe(text(all));
    expect(links(html)).toHaveLength(1);
    expect(html).not.toMatch(/href="[^"]*\/(terms|privacy)"/);
  });

  it("with no page keeps the plain sentence, no links, and a named checkbox", () => {
    const html = termsLabel({ terms: false, refund: false, privacy: false });
    expect(links(html)).toHaveLength(0);
    // The label wraps the input, so its text is the checkbox's accessible name.
    expect(html).toMatch(/^<label/);
    expect(html).toContain('type="checkbox"');
    expect(text(html)).toContain("I agree to the terms and conditions and the privacy policy");
  });
});
