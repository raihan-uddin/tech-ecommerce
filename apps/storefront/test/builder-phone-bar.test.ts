import type { BuildResult } from "@technova/clients/builder";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { BuilderShell } from "../src/components/builder/BuilderShell.tsx";
import { DEFAULT_STATE, type BuilderState } from "../src/lib/builder/state.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

vi.mock("../src/components/cart/CartDrawer.tsx", () => ({ CartDrawer: () => null }));
vi.mock("../src/lib/actions/builder.ts", () => ({
  evaluatePackage: async () => null,
  addPackageToCart: async () => null,
}));

const makeResult = (status: BuildResult["status"] = "ok"): BuildResult =>
  ({
    builder: "cctv",
    status,
    suggested_system: "analog",
    addon_offers: [],
    answers: {} as BuildResult["answers"],
    lines: Array.from({ length: 9 }, (_, i) => ({
      role: i === 0 ? "camera" : "accessory",
      product_id: `prod_${i}`,
      variant_id: `var_${i}`,
      title: `Part ${i + 1}`,
      path: `/part-${i + 1}`,
      thumbnail: null,
      sku: null,
      quantity: 1,
      unit_price: 2000,
      total: 2000,
      auto: true,
    })),
    checks: [],
    swaps: [],
    storage: null,
    installation: { mode: "phone", amount: null, extras: [], quoted_separately: [] },
    totals: { currency: "BDT", items: 18000, installation: null, total: 18000 },
    survey: { mode: "off", fee: null },
    actions: [],
    quote: { priced_at: "2026-12-17T00:00:00.000Z", note: { en: "n", bn: "ন" } },
  }) as BuildResult;

function renderShell(
  locale: "en" | "bn",
  state: BuilderState = DEFAULT_STATE,
  result: BuildResult | null = makeResult(),
) {
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: { builder: (locale === "bn" ? bn : en).builder },
      children: createElement(BuilderShell, {
        initialState: state,
        initialResult: result,
        fromLink: true,
        contact: "/contact",
        call: null,
        whatsapp: null,
        pageUrl: "https://shop.test/package-builder/cctv",
      }),
    }),
  );
}

/** Extract just the phone package bar markup so assertions don't accidentally match desktop/tablet. */
function phoneBarSlice(html: string): string {
  const start = html.indexOf('data-testid="phone-package-bar"');
  expect(start).toBeGreaterThan(-1);
  const tabletStart = html.indexOf("md:block lg:hidden", start);
  expect(tabletStart).toBeGreaterThan(start);
  return html.slice(start, tabletStart);
}

describe("CCTV builder phone package bar (issue 1343)", () => {
  it("renders dark surface bar with count, API total, dialog trigger and Next on steps 1–6 (EN)", () => {
    const bar = phoneBarSlice(renderShell("en", { ...DEFAULT_STATE, step: 2 }));
    expect(bar).toContain("bg-surface-dark");
    expect(bar).toContain("md:hidden");
    expect(bar).toContain('aria-haspopup="dialog"');
    // No aria-label: the visible count and total are the name (WCAG label-in-name).
    expect(bar).not.toContain("aria-label=");
    expect(bar).toContain("4 cameras · 9 items");
    expect(bar).toMatch(/data-testid="phone-bar-total"[^>]*>৳\s?18,000/);
    expect(bar).toContain(">Next<");
    expect(bar).not.toContain("Add all to cart");
  });

  it("renders Bangla labels with Latin digits on /bn", () => {
    const bar = phoneBarSlice(renderShell("bn", { ...DEFAULT_STATE, step: 2 }));
    expect(bar).toContain("4টি ক্যামেরা · 9টি পণ্য");
    expect(bar).toMatch(/data-testid="phone-bar-total"[^>]*>৳\s?18,000/);
    expect(bar).toContain(`>${bn.builder.nextShort}<`);
    expect(bar).not.toMatch(/[০-৯]/);
  });

  it("shows Add all to cart on step 7 and disables it when the package is blocked", () => {
    const okBar = phoneBarSlice(renderShell("en", { ...DEFAULT_STATE, step: 7 }, makeResult("ok")));
    expect(okBar).toContain("Add all to cart");
    expect(okBar).not.toContain(">Next<");
    expect(okBar).not.toMatch(/disabled=""[^>]*>.*Add all to cart/);

    const blockedBar = phoneBarSlice(
      renderShell("en", { ...DEFAULT_STATE, step: 7 }, makeResult("blocked")),
    );
    expect(blockedBar).toContain("Add all to cart");
    expect(blockedBar).toContain("disabled");

    const bnBar = phoneBarSlice(renderShell("bn", { ...DEFAULT_STATE, step: 7 }, makeResult("ok")));
    expect(bnBar).toContain(bn.builder.addAll);
  });

  it("shows a dash and disables Next while there is no result", () => {
    const bar = phoneBarSlice(renderShell("en", { ...DEFAULT_STATE, step: 2 }, null));
    expect(bar).toMatch(/data-testid="phone-bar-total"[^>]*>—/);
    expect(bar).toMatch(/<button[^>]*disabled[^>]*><span[^>]*>Next/);
  });

  it("hides the in-content Next button on phones while keeping it from md up", () => {
    const html = renderShell("en", { ...DEFAULT_STATE, step: 2 });
    expect(html).toMatch(/class="[^"]*max-md:hidden[^"]*"[^>]*>.*Next: Cameras/);
  });
});
