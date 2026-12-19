import type { BuildResult } from "@technova/clients/builder";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BuilderShell } from "../src/components/builder/BuilderShell.tsx";
import { PackageSummary } from "../src/components/builder/PackageSummary.tsx";
import { DEFAULT_STATE } from "../src/lib/builder/state.ts";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };

vi.mock("../src/components/cart/CartDrawer.tsx", () => ({ CartDrawer: () => null }));
vi.mock("../src/lib/actions/builder.ts", () => ({
  evaluatePackage: async () => null,
  addPackageToCart: async () => null,
}));

// Issue 1342: desktop sidebar collapses the item list behind "Show N items" (aria-expanded),
// keeping totals, checks and actions visible; the phone sheet keeps the list open.

const makeLine = (n: number) => ({
  role: "camera" as const,
  product_id: `prod_${n}`,
  variant_id: `var_${n}`,
  title: `Part ${n}`,
  path: `/part-${n}`,
  thumbnail: null,
  sku: null,
  quantity: 1,
  unit_price: 2000,
  total: 2000,
  auto: true,
});

const makeResult = (count: number): BuildResult =>
  ({
    builder: "cctv",
    status: "ok",
    suggested_system: "analog",
    addon_offers: [],
    answers: {} as BuildResult["answers"],
    lines: Array.from({ length: count }, (_, i) => makeLine(i + 1)),
    checks: [
      {
        id: "recorder_channels",
        level: "ok",
        message: { en: "Recorder fits all cameras", bn: "রেকর্ডার সব ক্যামেরায় মানানসই" },
      },
    ],
    swaps: [],
    storage: null,
    installation: { mode: "phone", amount: null, extras: [], quoted_separately: [] },
    totals: {
      currency: "BDT",
      items: count * 2000,
      installation: null,
      total: count * 2000,
    },
    survey: { mode: "off", fee: null },
    actions: [],
    quote: { priced_at: "2026-12-17T00:00:00.000Z", note: { en: "Quote note", bn: "কোট নোট" } },
  }) as BuildResult;

function renderSummary(
  locale: "en" | "bn",
  count: number,
  props: { collapseLines?: boolean } = {},
) {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      locale={locale}
      messages={{ builder: (locale === "bn" ? bn : en).builder }}
    >
      <PackageSummary result={makeResult(count)} title="Your package" {...props}>
        <button type="button">Add package to cart</button>
      </PackageSummary>
    </NextIntlClientProvider>,
  );
}

describe("PackageSummary collapsed items toggle (issue 1342)", () => {
  it("collapses the item list behind a button with aria-expanded=false and the item count", () => {
    const html = renderSummary("en", 7, { collapseLines: true });
    expect(html).toContain('data-testid="package-lines-toggle"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Show 7 items");
    expect(html).not.toContain('data-testid="package-lines"');
    // Totals and actions stay visible; passing checks fold behind one line; no EMI line.
    expect(html).toContain('data-testid="package-total"');
    expect(html).toContain('data-testid="package-checks-toggle"');
    expect(html).toContain("All checks passed");
    expect(html).toMatch(/<ul[^>]*hidden=""[^>]*data-testid="package-checks"/);
    expect(html).toContain("Add package to cart");
    expect(html).not.toMatch(/\bEMI\b/i);
  });

  it("uses singular for 1 item and renders Bangla with Latin digits", () => {
    expect(renderSummary("en", 1, { collapseLines: true })).toContain("Show 1 item");
    const bangla = renderSummary("bn", 7, { collapseLines: true });
    expect(bangla).toContain('aria-expanded="false"');
    expect(bangla).toContain("7টি পণ্য দেখুন");
    expect(bangla).not.toContain('data-testid="package-lines"');
    // Expanded label formats cleanly in both locales.
    const tEn = createTranslator({ locale: "en", messages: en, namespace: "builder" });
    const tBn = createTranslator({ locale: "bn", messages: bn, namespace: "builder" });
    expect(tEn("hideItems", { count: 7, n: "7" })).toBe("Hide 7 items");
    expect(tEn("hideItems", { count: 1, n: "1" })).toBe("Hide 1 item");
    expect(tBn("hideItems", { count: 7, n: "7" })).toBe("7টি পণ্য লুকান");
  });

  it("omits the toggle when there are no lines", () => {
    const html = renderSummary("en", 0, { collapseLines: true });
    expect(html).not.toContain('data-testid="package-lines-toggle"');
    expect(html).not.toContain('data-testid="package-lines"');
  });

  it("keeps the item list open by default when collapseLines is false (phone sheet / Quick quote)", () => {
    const html = renderSummary("en", 4);
    expect(html).not.toContain('data-testid="package-lines-toggle"');
    expect(html).toContain('data-testid="package-lines"');
    expect(html).toContain("Part 1");
    expect(html).toContain("Part 4");
  });

  it("BuilderShell renders the desktop sidebar collapsed by default", () => {
    vi.stubGlobal("window", { location: { href: "https://shop.test/package-builder/cctv" } });
    try {
      const html = renderToStaticMarkup(
        <NextIntlClientProvider locale="en" messages={{ builder: en.builder }}>
          <BuilderShell
            initialState={DEFAULT_STATE}
            initialResult={makeResult(7)}
            fromLink={false}
            contact="/contact"
            call={null}
            whatsapp={null}
          />
        </NextIntlClientProvider>,
      );
      expect(html).toContain('data-testid="package-lines-toggle"');
      expect(html).toContain('aria-expanded="false"');
      expect(html).toContain("Show 7 items");
      expect(html).not.toContain('data-testid="package-lines"');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
