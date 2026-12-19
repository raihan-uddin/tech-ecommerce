import type { BuildResult } from "@technova/clients/builder";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";
import {
  AccessoriesStep,
  PlaceStep,
  RecorderStep,
} from "../src/components/builder/BuilderSteps.tsx";
import {
  decodeState,
  DEFAULT_STATE,
  encodeState,
  type BuilderState,
} from "../src/lib/builder/state.ts";
import en from "../messages/en.json" with { type: "json" };
import bn from "../messages/bn.json" with { type: "json" };

vi.mock("../src/components/cart/CartDrawer.tsx", () => ({ CartDrawer: () => null }));
vi.mock("../src/lib/actions/builder.ts", () => ({
  evaluatePackage: async () => null,
  addPackageToCart: async () => null,
}));

const makeResult = (mode: "band" | "phone"): BuildResult =>
  ({
    builder: "cctv",
    status: "ok",
    suggested_system: "analog",
    addon_offers: [],
    answers: {
      place: "home",
      cameras: { indoor: 2, outdoor: 2 },
      system: "ip",
      installation: { choice: "install" },
    } as BuildResult["answers"],
    lines: [],
    checks: [],
    swaps: [],
    storage: null,
    installation: {
      mode,
      amount: mode === "band" ? 2500 : null,
      extras: [],
      quoted_separately: [],
    },
    totals: {
      currency: "BDT",
      items: 15000,
      installation: mode === "band" ? 2500 : null,
      total: mode === "band" ? 17500 : 15000,
    },
    survey: { mode: "off", fee: null },
    actions: [],
    quote: { priced_at: "2026-12-17T00:00:00.000Z", note: { en: "n", bn: "ন" } },
  }) as BuildResult;

const provide = (locale: "en" | "bn", node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: { builder: (locale === "bn" ? bn : en).builder },
      children: node,
    }),
  );

describe("CCTV builder step 1 questions (issue 1335)", () => {
  it("renders place subtitles, already-have choices, and never 'Replace old cameras' (EN + বাংলা)", () => {
    const enHtml = provide(
      "en",
      createElement(PlaceStep, {
        state: DEFAULT_STATE,
        result: makeResult("band"),
        setAnswers: () => {},
      }),
    );
    expect(enHtml).toContain("Gate, door, parking");
    expect(enHtml).toContain("Counter, entrance, store");
    expect(enHtml).toContain("What do you already have?");
    expect(enHtml).toContain("Nothing, a new system");
    expect(enHtml).toContain("I have a recorder (DVR / XVR / NVR)");
    expect(enHtml).not.toMatch(/Replace old cameras/i);
    expect(enHtml).not.toContain('data-testid="own-channels"');

    const bnHtml = provide(
      "bn",
      createElement(PlaceStep, {
        state: DEFAULT_STATE,
        result: makeResult("band"),
        setAnswers: () => {},
      }),
    );
    expect(bnHtml).toContain(bn.builder.placeSub_home);
    expect(bnHtml).toContain(bn.builder.alreadyHaveQuestion);
    expect(bnHtml).toContain(bn.builder.alreadyHaveRecorder);
    expect(bnHtml).not.toMatch(/[০-৯]/);
  });

  it("shows channel count chips on step 1 when has_recorder is true", () => {
    const state: BuilderState = {
      ...DEFAULT_STATE,
      answers: { ...DEFAULT_STATE.answers, has_recorder: true, recorder_channels: 8 },
    };
    const html = provide(
      "en",
      createElement(PlaceStep, {
        state,
        result: makeResult("band"),
        setAnswers: () => {},
      }),
    );
    expect(html).toContain('data-testid="own-channels"');
    expect(html).toContain("4 channels");
    expect(html).toContain("8 channels");
    expect(html).toContain("16 channels");
    expect(html).toContain("32 channels");
    expect(html).toContain("Not sure");
  });

  it("shows 'Where is the site?' only in band mode, hiding it in phone mode", () => {
    const bandHtml = provide(
      "en",
      createElement(PlaceStep, {
        state: DEFAULT_STATE,
        result: makeResult("band"),
        setAnswers: () => {},
      }),
    );
    expect(bandHtml).toContain('data-testid="site-location"');
    expect(bandHtml).toContain("Where is the site?");
    expect(bandHtml).toContain("Inside Dhaka");
    expect(bandHtml).toContain("Outside Dhaka");

    const phoneHtml = provide(
      "en",
      createElement(PlaceStep, {
        state: DEFAULT_STATE,
        result: makeResult("phone"),
        setAnswers: () => {},
      }),
    );
    expect(phoneHtml).not.toContain('data-testid="site-location"');
    expect(phoneHtml).not.toContain("Where is the site?");
  });

  it("removes the own-recorder checkbox from step 4 and outside-Dhaka checkbox from step 6", () => {
    const step4 = provide(
      "en",
      createElement(RecorderStep, {
        state: { ...DEFAULT_STATE, step: 4 },
        result: makeResult("band"),
        setAnswers: () => {},
        setPick: () => {},
        go: () => {},
      }),
    );
    expect(step4).not.toContain('type="checkbox"');
    expect(step4).not.toContain("I already have a recorder");

    for (const mode of ["band", "phone"] as const) {
      const step6 = provide(
        "en",
        createElement(AccessoriesStep, {
          state: { ...DEFAULT_STATE, step: 6 },
          result: makeResult(mode),
          setAnswers: () => {},
          setPick: () => {},
        }),
      );
      expect(step6).not.toContain("outside Dhaka");
      expect(step6).not.toContain('type="checkbox"');
    }
  });

  it("step 4 with an own recorder: the note and a Change button back to step 1, EN and বাংলা", () => {
    for (const [locale, change] of [
      ["en", "Change Place"],
      ["bn", "জায়গা বদলান"],
    ] as const) {
      const html = provide(
        locale,
        createElement(RecorderStep, {
          state: {
            ...DEFAULT_STATE,
            step: 4,
            answers: { ...DEFAULT_STATE.answers, has_recorder: true },
          },
          result: makeResult("band"),
          setAnswers: () => {},
          setPick: () => {},
          go: () => {},
        }),
      );
      expect(html).toContain(`aria-label="${change}"`);
    }
  });

  it("round-trips has_recorder, recorder_channels and outside_dhaka through ?p=", () => {
    const state: BuilderState = {
      answers: {
        place: "shop",
        cameras: { indoor: 3, outdoor: 1 },
        has_recorder: true,
        recorder_channels: 8,
        installation: { choice: "install", outside_dhaka: true },
      },
      picks: {},
      step: 1,
    };
    expect(decodeState(encodeState(state))).toEqual(state);
  });
});
