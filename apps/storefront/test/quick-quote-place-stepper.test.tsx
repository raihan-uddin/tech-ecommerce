import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { QuickQuote } from "../src/components/builder/QuickQuote.tsx";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

vi.mock("../src/components/cart/CartDrawer.tsx", () => ({ CartDrawer: () => null }));
vi.mock("../src/lib/actions/builder.ts", () => ({
  quickQuotePackage: async () => null,
  addPackageToCart: async () => null,
}));

const render = (locale: "en" | "bn") =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: { builder: (locale === "bn" ? bn : en).builder },
      children: createElement(QuickQuote, {
        initial: null,
        builderHref: "/package-builder/cctv",
        contact: "/contact",
      }),
    }),
  );

// Extra places are a labelled [−] n [+] stepper like the full builder, not a text link.
describe("Quick quote extra places stepper", () => {
  it("shows a row per mount with − count + and named buttons, EN and বাংলা", () => {
    for (const [locale, m] of [
      ["en", en],
      ["bn", bn],
    ] as const) {
      const html = render(locale);
      for (const where of ["indoor", "outdoor"] as const) {
        expect(html).toContain(`data-testid="extra-${where}"`);
        expect(html).toMatch(new RegExp(`data-testid="extra-count-${where}"[^>]*>0<`));
      }
      expect(html).toContain(m.builder.extraIndoor);
      expect(html).toContain(m.builder.extraOutdoor);
      expect(html).toContain(`aria-label="${m.builder.addIndoor}"`);
      expect(html).toContain(`aria-label="${m.builder.removeOutdoor}"`);
    }
  });
});
