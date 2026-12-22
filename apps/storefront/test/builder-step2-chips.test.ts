import type { BuildResult } from "@technova/clients/builder";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import { BuilderShell } from "../src/components/builder/BuilderShell.tsx";
import { PrioritiesField } from "../src/components/builder/BuilderSteps.tsx";
import { DEFAULT_STATE, type BuilderState } from "../src/lib/builder/state.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

vi.mock("../src/components/cart/CartDrawer.tsx", () => ({ CartDrawer: () => null }));
vi.mock("../src/lib/actions/builder.ts", () => ({
  evaluatePackage: async () => null,
  addPackageToCart: async () => null,
}));

const RESULT: BuildResult = {
  builder: "cctv",
  status: "ok",
  suggested_system: "analog",
  addon_offers: [],
  answers: {} as BuildResult["answers"],
  lines: [],
  checks: [],
  swaps: [],
  storage: null,
  installation: { mode: "phone", amount: null, extras: [], quoted_separately: [] },
  totals: { currency: "BDT", items: 10000, installation: null, total: 10000 },
  survey: { mode: "off", fee: null },
  actions: [],
  quote: { priced_at: "2026-12-17T00:00:00.000Z", note: { en: "n", bn: "ন" } },
};

const render = (locale: "en" | "bn", node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: { builder: (locale === "bn" ? bn : en).builder },
      children: node,
    }),
  );

const shell = (state: BuilderState, locale: "en" | "bn" = "en") =>
  render(
    locale,
    createElement(BuilderShell, {
      initialState: state,
      initialResult: RESULT,
      fromLink: true,
      contact: "/contact",
      call: null,
      whatsapp: null,
      pageUrl: "https://shop.test/package-builder/cctv",
    }),
  );

describe("Cameras step (step 3 since issue 1376): What matters most chips and spare-channel note (issue 1336)", () => {
  it("renders the single 5-chip row (with Same brand throughout 5th) and spare-channel note on the Cameras step in EN and বাংলা", () => {
    const step2: BuilderState = { ...DEFAULT_STATE, step: 3 };
    const html = shell(step2, "en");
    expect(html).toContain('data-testid="priorities"');
    expect(html).toContain("What matters most?");
    expect(html).toContain("Lowest price");
    expect(html).toContain("Sharper picture");
    expect(html).not.toContain("4MP+");
    expect(html).toContain("Colour picture at night");
    expect(html).toContain("Record sound");
    expect(html).toContain("Same brand throughout");
    expect(html).not.toContain("Talk &amp; siren");
    const positions = [
      "Lowest price",
      "Sharper picture",
      "Colour picture at night",
      "Record sound",
      "Same brand throughout",
    ].map((label) => html.indexOf(label));
    expect(positions.every((i) => i >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(html).toContain('data-testid="spare-channels-note"');
    expect(html).toContain(
      "Planning to add cameras later? Ask us for a recorder with spare channels.",
    );

    const bangla = shell(step2, "bn");
    expect(bangla).toContain(bn.builder.mattersMost);
    expect(bangla).toContain(bn.builder.priority_budget);
    expect(bangla).toContain(bn.builder.priority_quality);
    expect(bangla).not.toContain("4MP+");
    expect(bangla).toContain(bn.builder.wish_colour_at_night);
    expect(bangla).toContain(bn.builder.wish_audio);
    expect(bangla).toContain(bn.builder.priority_brand_match);
    expect(bangla).toContain(bn.builder.spareChannelsNote);
  });

  it("hides the spare-channels note when the shopper already has a recorder", () => {
    const withOwnRecorder: BuilderState = {
      ...DEFAULT_STATE,
      step: 3,
      answers: { ...DEFAULT_STATE.answers, has_recorder: true },
    };
    const html = shell(withOwnRecorder, "en");
    expect(html).not.toContain('data-testid="spare-channels-note"');
    expect(html).not.toContain(en.builder.spareChannelsNote);
  });

  it("shows tap-order ranks on active priorities (including brand_match) and pressed state on active wishes", () => {
    const html = render(
      "en",
      createElement(PrioritiesField, {
        state: {
          ...DEFAULT_STATE,
          step: 2,
          answers: {
            ...DEFAULT_STATE.answers,
            priorities: ["quality", "budget", "brand_match"],
            colour_at_night: true,
            audio: true,
          },
        },
        setAnswers: () => {},
      }),
    );
    expect(html).toContain("Sharper picture");
    expect(html).toContain("Same brand throughout");
    expect(html).toContain("(choice 1)");
    expect(html).toContain("(choice 2)");
    expect(html).toContain("(choice 3)");
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(5);
  });

  it("does not render the chip row on the System step (step 2 since issue 1376)", () => {
    const html = shell({ ...DEFAULT_STATE, step: 2 }, "en");
    expect(html).not.toContain('data-testid="priorities"');
    expect(html).not.toContain("What matters most?");
    expect(html).not.toContain("Lowest price");
    // The IP card says "Sharper picture (4MP and up)" (#1337); the chip label is not there.
    expect(html).not.toContain(">Sharper picture<");
    expect(html).not.toContain("Same brand throughout");
  });
});
