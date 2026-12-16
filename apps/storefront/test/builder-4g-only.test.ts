import { DEFAULT_BUILDER_SETTINGS } from "@technova/clients/builder";
import { evaluate, type Part } from "@technova/clients/builder-engine";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { ReviewStep } from "../src/components/builder/BuilderSteps.tsx";
import { PackageSummary } from "../src/components/builder/PackageSummary.tsx";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

// A package of 4G cameras only (issue 1350): they record to their own card or the cloud, so the engine
// adds no recorder or disk. The review step and the package summary draw it without one.
vi.mock("server-only", () => ({}));
vi.mock("../src/lib/data/settings.ts", () => ({ getBusinessSettings: async () => null }));
vi.mock("../src/components/cart/CartDrawer.tsx", () => ({ CartDrawer: () => null }));
vi.mock("../src/lib/actions/builder.ts", () => ({
  evaluatePackage: async () => null,
  addPackageToCart: async () => null,
  stepOptions: async () => ({ error: "unavailable" }),
}));

const cam: Part = {
  product_id: "prod_4g",
  variant_id: "var_4g",
  title: "Solar 4G Camera",
  path: "/solar-4g",
  thumbnail: null,
  sku: "S4G",
  brand: "Imou",
  price: 9000,
  stock: "in",
  available: 20,
  attributes: {
    signal: "ip",
    resolution_mp: 3,
    indoor_outdoor: "outdoor",
    connection: "4g",
    power: ["ac"],
  },
};
const result = evaluate(
  {
    answers: { place: "home", cameras: { indoor: 0, outdoor: 2 }, system: "ip" },
    picks: { cameras: [{ variant_id: "var_4g", quantity: 2 }] },
  },
  [cam],
  {
    settings: DEFAULT_BUILDER_SETTINGS,
    installs: true,
    min_margin_pct: 0,
    now: "2026-12-17T00:00:00.000Z",
  },
);

const provide = (locale: "en" | "bn", node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: { builder: (locale === "bn" ? bn : en).builder },
      children: node,
    }),
  );

describe("4G-only package (issue 1350)", () => {
  it("the engine adds no recorder or disk", () => {
    expect(result.status).toBe("ok");
    expect(result.lines.map((l) => l.role)).toEqual(["camera"]);
  });

  it.each([
    ["en", "own memory card or the cloud"],
    ["bn", "নিজের মেমরি কার্ড বা ক্লাউডে"],
  ] as const)(
    "%s: the review step draws it with no recorder; the summary says where it records",
    (locale, text) => {
      const review = provide(
        locale,
        createElement(ReviewStep, { result, go: () => {}, actions: null }),
      );
      const summary = provide(locale, createElement(PackageSummary, { result, title: "Package" }));
      // The review: the cameras and the totals, no recording group (no recorder, no disk).
      expect(review).toContain("Solar 4G Camera");
      expect(review).not.toContain('data-group="recording"');
      expect(review).toContain('data-testid="review-total"');
      expect(review).toContain((locale === "bn" ? bn : en).builder.after3Phone);
      expect(review).not.toContain((locale === "bn" ? bn : en).builder.after3);
      expect(review).toContain((locale === "bn" ? bn : en).builder.after4Phone);
      // The summary says where they record.
      expect(summary).toContain("Solar 4G Camera");
      expect(summary).toContain(text);
    },
  );
});
