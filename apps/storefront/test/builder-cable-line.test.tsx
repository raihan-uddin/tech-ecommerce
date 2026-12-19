import type { BuildResult, Line } from "@technova/clients/builder";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccessoriesStep } from "../src/components/builder/BuilderSteps.tsx";
import { DEFAULT_STATE, type BuilderState } from "../src/lib/builder/state.ts";
import en from "../messages/en.json" with { type: "json" };

// The step's option lists load through server actions (not under test here).
vi.mock("server-only", () => ({}));
vi.mock("../src/lib/actions/builder.ts", () => ({ stepOptions: async () => ({ error: true }) }));

// Step 6 (#1340, P-02d): the length per camera sits in the first cable card, once, even when a
// hybrid package has two cable lines (Cat6 for the IP cameras, coax for the analog ones).

const cable = (id: string, title: string, metres: number): Line => ({
  role: "cable",
  product_id: `prod_${id}`,
  variant_id: `var_${id}`,
  title,
  path: `/${id}`,
  thumbnail: null,
  sku: null,
  quantity: metres,
  unit_price: 30,
  total: metres * 30,
  auto: true,
});

const result = (lines: Line[], system: "analog" | "hybrid"): BuildResult =>
  ({
    builder: "cctv",
    status: "ok",
    suggested_system: "analog",
    addon_offers: [],
    answers: { system, analog_cable: "coax", cable_m_per_camera: 25 } as BuildResult["answers"],
    lines,
    checks: [],
    swaps: [],
    storage: null,
    installation: { mode: "off", amount: null, extras: [], quoted_separately: [] },
    totals: { currency: "BDT", items: 0, installation: null, total: 0 },
    survey: { mode: "off", fee: null },
    actions: [],
    quote: { priced_at: "2026-12-19T00:00:00.000Z", note: { en: "", bn: "" } },
  }) as BuildResult;

const render = (r: BuildResult) => {
  const state: BuilderState = {
    ...DEFAULT_STATE,
    answers: { place: "home", cameras: { indoor: 2, outdoor: 2 }, system: r.answers.system },
    step: 6,
  };
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Dhaka">
      <AccessoriesStep state={state} result={r} setAnswers={() => {}} setPick={() => {}} />
    </NextIntlClientProvider>,
  );
};

const count = (html: string, s: string) => html.split(s).length - 1;

describe("step 6 cable length line", () => {
  it("a hybrid package with Cat6 and coax shows the line once, in the first cable card", () => {
    const html = render(
      result([cable("cat6", "Cat6 Cable", 50), cable("coax", "RG59 Coax Cable", 50)], "hybrid"),
    );
    expect(count(html, 'data-testid="cable-length-line"')).toBe(1);
    expect(count(html, 'data-testid="cable-length-text"')).toBe(1);
    // It is in the Cat6 card (the first), not the coax one.
    const cat6 = html.slice(html.indexOf('data-role="cable"'), html.indexOf("RG59 Coax Cable"));
    expect(cat6).toContain('data-testid="cable-length-line"');
  });

  it("one cable line: in its card; no cable line: under the list", () => {
    expect(
      count(render(result([cable("cat6", "Cat6 Cable", 100)], "analog")), "cable-length-line"),
    ).toBe(1);
    const none = render(result([], "analog"));
    expect(count(none, 'data-testid="cable-length-line"')).toBe(1);
    expect(none).not.toContain('data-role="cable"');
  });
});
