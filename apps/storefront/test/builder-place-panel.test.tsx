import type { BuildResult, Option } from "@technova/clients/builder";
import { NextIntlClientProvider, createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { recorderChannelLabel } from "../src/components/builder/OptionList.tsx";
import { PackageSummary } from "../src/components/builder/PackageSummary.tsx";
import {
  DEFAULT_STATE,
  NO_CAMERA_FILTERS,
  PLACE_CAMERAS,
  cameraView,
  recorderFilterChoices,
  withPlace,
  type BuilderState,
} from "../src/lib/builder/state.ts";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };

// The builder panel and place step (18 Dec): a place brings its starting cameras, the panel is a
// sample until Cameras, passing checks fold, the recording estimate shows once, recorders filter.

describe("a place brings its starting cameras", () => {
  it("moves the untouched count to the new place's start and drops the camera pick", () => {
    const start: BuilderState = {
      ...DEFAULT_STATE,
      picks: { cameras: [{ variant_id: "var_cam", quantity: 4 }] },
    };
    const office = withPlace(start, "office");
    expect(office.answers).toMatchObject({ place: "office", cameras: PLACE_CAMERAS.office });
    expect(office.picks.cameras).toBeUndefined();
    const factory = withPlace(office, "factory");
    expect(factory.answers.cameras).toEqual({ indoor: 8, outdoor: 8 });
    expect(withPlace(factory, "home").answers.cameras).toEqual({ indoor: 2, outdoor: 2 });
  });

  it("keeps a count the customer changed, and its pick", () => {
    const own: BuilderState = {
      ...DEFAULT_STATE,
      answers: { place: "home", cameras: { indoor: 5, outdoor: 1 } },
      picks: { cameras: [{ variant_id: "var_cam", quantity: 6 }] },
    };
    const shop = withPlace(own, "shop");
    expect(shop.answers).toMatchObject({ place: "shop", cameras: { indoor: 5, outdoor: 1 } });
    expect(shop.picks.cameras).toHaveLength(1);
    expect(withPlace(own, "home")).toBe(own);
  });

  it("starts each place inside the range it shows", () => {
    const total = (p: keyof typeof PLACE_CAMERAS) =>
      PLACE_CAMERAS[p].indoor + PLACE_CAMERAS[p].outdoor;
    expect(total("home")).toBe(4);
    expect(total("shop")).toBe(4);
    expect(total("office")).toBe(8);
    expect(total("factory")).toBe(16);
  });
});

const recorder = (id: string, brand: string, channels: number): Option =>
  ({
    product_id: `prod_${id}`,
    variant_id: `var_${id}`,
    title: `${brand} ${channels}-Channel`,
    path: `/${id}`,
    thumbnail: null,
    brand,
    price: 2000 + channels * 100,
    stock: "in",
    disabled: false,
    attributes: { channels, signal: "hd_analog" },
    price_difference: 0,
  }) as Option;

describe("recorder filters", () => {
  const list = [
    recorder("a", "Uniview", 4),
    recorder("b", "Dahua", 4),
    recorder("c", "Uniview", 8),
    recorder("d", "Uniview", 16),
  ];

  it("offers the channel counts and brands in the list, no camera chips", () => {
    expect(recorderFilterChoices(list)).toEqual({
      mp: [],
      brands: ["Uniview", "Dahua"],
      night: false,
      channels: [4, 8, 16],
    });
  });

  it("filters by channel count and keeps the current pick in view", () => {
    const four = cameraView(list, { ...NO_CAMERA_FILTERS, channels: 4 }, "var_d", false);
    expect(four.matching).toBe(2);
    expect(four.shown.map((o) => o.variant_id)).toEqual(["var_d", "var_a", "var_b"]);
  });

  it("renders singular channel chip for 1-channel recorders in EN and Bangla (issue 1503)", () => {
    const tEn = createTranslator({ locale: "en", messages: en, namespace: "builder" });
    const tBn = createTranslator({ locale: "bn", messages: bn, namespace: "builder" });

    expect(recorderChannelLabel(1, tEn)).toBe("1 channel");
    expect(recorderChannelLabel(4, tEn)).toBe("4 channels");
    expect(recorderChannelLabel(16, tEn)).toBe("16 channels");
    expect(tEn("attr_channels", { value: "1" })).toBe("1 channel");
    expect(tEn("attr_channels", { value: "4" })).toBe("4 channels");

    expect(recorderChannelLabel(1, tBn)).toBe("1 চ্যানেল");
    expect(recorderChannelLabel(4, tBn)).toBe("4 চ্যানেল");
    expect(tBn("attr_channels", { value: "1" })).toBe("1 চ্যানেল");
  });
});

const result = (over: Partial<BuildResult> = {}): BuildResult =>
  ({
    builder: "cctv",
    status: "ok",
    answers: {} as BuildResult["answers"],
    lines: [],
    checks: [
      { id: "recorder_channels", level: "ok", message: { en: "4 of 8 channels used.", bn: "" } },
      {
        id: "storage_days",
        level: "ok",
        message: { en: "About 46 days of recording (estimate); you asked for 30.", bn: "" },
      },
    ],
    swaps: [],
    storage: { days_continuous: 46, days_motion: 138, disks: [] },
    installation: { mode: "self", amount: null, extras: [], quoted_separately: [] },
    totals: { currency: "BDT", items: 18000, installation: null, total: 18000 },
    survey: { mode: "off", fee: null },
    actions: [],
    quote: { priced_at: "2026-12-18T00:00:00.000Z", note: { en: "Quote note", bn: "" } },
    ...over,
  }) as BuildResult;

const render = (r: BuildResult, props: { collapseLines?: boolean; preview?: boolean } = {}) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="Asia/Dhaka">
      <PackageSummary result={r} title="Your package" {...props}>
        <button type="button">Add package to cart</button>
      </PackageSummary>
    </NextIntlClientProvider>,
  );

describe("the package panel", () => {
  it("says the recording estimate once", () => {
    const html = render(result());
    expect(html).toContain('data-testid="package-storage"');
    expect(html).not.toContain("you asked for 30");
    expect(html).toContain("4 of 8 channels used.");
  });

  it("keeps a recording shortfall in the checks", () => {
    const short = result({
      checks: [
        {
          id: "storage_days",
          level: "warn",
          message: { en: "About 12 days of recording (estimate); you asked for 30.", bn: "" },
        },
      ],
    });
    expect(render(short)).toContain("you asked for 30");
  });

  it("folds passing checks in the sidebar, and opens them when one needs attention", () => {
    const folded = render(result(), { collapseLines: true });
    expect(folded).toContain('data-testid="package-checks-toggle"');
    expect(folded).toMatch(/<ul[^>]*hidden=""[^>]*data-testid="package-checks"/);
    const warn = result({
      checks: [
        { id: "channels_full", level: "warn", message: { en: "Check the PoE budget.", bn: "" } },
      ],
    });
    const open = render(warn, { collapseLines: true });
    expect(open).not.toContain('data-testid="package-checks-toggle"');
    expect(open).toContain("Check the PoE budget.");
  });

  it("as a sample, says so and leaves out the checks and the estimate", () => {
    const html = render(result(), { preview: true });
    expect(html).toContain('data-testid="package-preview-note"');
    expect(html).toContain(en.builder.sampleNote);
    expect(html).not.toContain('data-testid="package-checks');
    expect(html).not.toContain('data-testid="package-storage"');
    const blocked = render(
      result({
        checks: [
          {
            id: "recorder_channels",
            level: "block",
            message: { en: "Your 4-channel recorder takes 4 cameras.", bn: "" },
          },
        ],
      }),
      { preview: true },
    );
    expect(blocked).toContain("Your 4-channel recorder takes 4 cameras.");
  });
});
