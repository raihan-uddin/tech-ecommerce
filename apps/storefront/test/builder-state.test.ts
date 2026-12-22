import type { BuildResult, Check, Option } from "@technova/clients/builder";
import { describe, expect, it } from "vitest";
import {
  applyFix,
  budgetStatus,
  cameraFilterChoices,
  cameraView,
  NO_CAMERA_FILTERS,
  STEPS,
  byMetre,
  chosenAnswers,
  customerChecks,
  decodeState,
  DEFAULT_SPOTS,
  DEFAULT_STATE,
  encodeState,
  parseState,
  priceDifference,
  seenPrices,
  spotCounts,
  togglePriority,
} from "../src/lib/builder/state.ts";
import {
  packageHref,
  placeTileTarget,
  readyPackage,
  surveyOffered,
} from "../src/lib/builder/packages.ts";
import { builderUrls } from "../src/lib/sitemap.ts";

const msg = (en: string) => ({ en, bn: "" });

describe("package builder state", () => {
  it("counts spots indoors and outdoors, plus extra places", () => {
    expect(spotCounts(DEFAULT_SPOTS)).toEqual({ indoor: 1, outdoor: 3, total: 4 });
    expect(spotCounts(["kitchen"], { indoor: 2, outdoor: 1 })).toEqual({
      indoor: 3,
      outdoor: 1,
      total: 4,
    });
  });

  it("round-trips a state through the ?p= value, Bangla-safe", () => {
    const state = {
      answers: {
        place: "shop" as const,
        cameras: { indoor: 3, outdoor: 1 },
        system: "ip" as const,
      },
      picks: { recorder: { variant_id: "variant_01ABC", quantity: 1 } },
      step: 4,
    };
    const p = encodeState(state);
    expect(p).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeState(p)).toEqual(state);
  });

  it("ignores junk, oversize and hand-edited links", () => {
    expect(decodeState(null)).toEqual(DEFAULT_STATE);
    expect(decodeState("%%%")).toEqual(DEFAULT_STATE);
    expect(decodeState("a".repeat(5000))).toEqual(DEFAULT_STATE);
    const odd = parseState({
      answers: { place: "moon", cameras: { indoor: 60, outdoor: 10 }, system: "laser" },
      picks: {
        recorder: { variant_id: "x'; drop", quantity: 1 },
        disk: { variant_id: "d1", quantity: 0 },
      },
      step: 99,
    });
    expect(odd).toEqual({
      answers: { place: "home", cameras: DEFAULT_STATE.answers.cameras },
      picks: {},
      step: 1,
    });
  });

  it("compares the total with the budget only when one is chosen", () => {
    expect(budgetStatus(19_000, 20_000)).toBe("within");
    expect(budgetStatus(21_000, 20_000)).toBe("over");
    expect(budgetStatus(99_000, null)).toBe("none");
  });

  it("never shows the margin check; problems come first", () => {
    const checks: Check[] = [
      { id: "recorder_channels", level: "ok", message: msg("ok") },
      { id: "margin", level: "warn", message: msg("staff only") },
      { id: "stock", level: "warn", message: msg("short") },
      { id: "balun", level: "block", message: msg("no ports") },
    ];
    expect(customerChecks(checks).map((c) => c.id)).toEqual([
      "balun",
      "stock",
      "recorder_channels",
    ]);
  });

  it("sends back the unit prices it showed", () => {
    expect(seenPrices(null)).toBeUndefined();
    const result = {
      lines: [
        { variant_id: "v1", unit_price: 2500 },
        { variant_id: "v2", unit_price: 9000 },
      ],
    } as unknown as BuildResult;
    expect(seenPrices(result)).toEqual({ v1: 2500, v2: 9000 });
  });

  it("applies a one-tap fix to the recorder, disk or PoE switch pick", () => {
    const fix = {
      role: "recorder" as const,
      variant_id: "nvr8",
      title: "8-ch",
      price_difference: 1200,
      label: msg("Switch"),
    };
    expect(applyFix({}, fix)).toEqual({ recorder: { variant_id: "nvr8", quantity: 1 } });
    expect(applyFix({}, { ...fix, role: "cable" })).toEqual({});
    // Several PoE switches (issue 1353): the fix carries their count.
    expect(applyFix({}, { ...fix, role: "poe_switch", quantity: 3 })).toEqual({
      poe_switch: { variant_id: "nvr8", quantity: 3 },
    });
  });
});

describe("builderUrls (sitemap)", () => {
  it("lists the hub in both locales only while the builder is on", () => {
    expect(builderUrls("https://shop.test", ["en", "bn"], false)).toEqual([]);
    expect(builderUrls("https://shop.test", ["en", "bn"], true).map((u) => u.loc)).toEqual([
      "https://shop.test/package-builder",
      "https://shop.test/bn/package-builder",
    ]);
  });
});

describe("builder steps 4-7 and ready-made packages", () => {
  it("keeps recording, days, cable and installation answers; drops odd ones", () => {
    const ok = parseState({
      answers: {
        place: "office",
        cameras: { indoor: 4, outdoor: 4 },
        recording: "motion",
        target_days: 60,
        analog_cable: "coax",
        installation: {
          choice: "install",
          outside_dhaka: true,
          cameras_above_15ft: 2,
          conduit_m: 40,
        },
      },
    });
    expect(ok.answers).toMatchObject({
      recording: "motion",
      target_days: 60,
      analog_cable: "coax",
      installation: {
        choice: "install",
        outside_dhaka: true,
        cameras_above_15ft: 2,
        conduit_m: 40,
      },
    });
    const odd = parseState({
      answers: {
        place: "home",
        cameras: { indoor: 1, outdoor: 1 },
        target_days: 90,
        analog_cable: "fibre",
        installation: { choice: "drone", conduit_m: 99999 },
      },
    });
    expect(odd.answers).toEqual({ place: "home", cameras: { indoor: 1, outdoor: 1 } });
    expect(
      parseState({
        answers: {
          place: "home",
          cameras: { indoor: 1, outdoor: 1 },
          installation: { choice: "self", cameras_above_15ft: -1, conduit_m: 2.5 },
        },
      }).answers.installation,
    ).toEqual({ choice: "self" });
  });

  it("shows the API's price difference with its sign", () => {
    expect(priceDifference(0, "Same price")).toBe("Same price");
    expect(priceDifference(1200, "")).toMatch(/^\+৳\s?1,200$/);
    expect(priceDifference(-300, "")).toMatch(/^−৳\s?300$/);
  });

  it("knows its presets and the hub card of each", () => {
    expect(readyPackage("shop")?.answers.cameras).toEqual({ indoor: 3, outdoor: 1 });
    expect(readyPackage("factory")).toBeNull();
    expect(readyPackage("../x")).toBeNull();
    expect(packageHref("office")).toBe("/package-builder#package-office");
  });

  it("home place tiles open their package only while the builder is on", () => {
    expect(placeTileTarget({ package: "home" }, "/cctv-camera", true)).toBe(
      "/package-builder#package-home",
    );
    expect(placeTileTarget({ package: "home" }, "/cctv-camera", false)).toBe("/cctv-camera");
    expect(placeTileTarget({}, "/cctv-camera", true)).toBe("/cctv-camera");
    expect(placeTileTarget({ package: "shop" }, null, false)).toBeNull();
    expect(placeTileTarget({ package: "shop" }, null, true)).toBe("/package-builder#package-shop");
  });
});

describe("contract wishes (P-00 Q3, P-02 What matters most)", () => {
  it("keeps own recorder, wishes and ordered priorities; drops odd ones", () => {
    const base = { place: "home", cameras: { indoor: 2, outdoor: 2 } };
    expect(
      parseState({
        answers: {
          ...base,
          has_recorder: true,
          recorder_channels: 8,
          colour_at_night: true,
          audio: true,
          priorities: ["quality", "budget", "quality", "speed"],
        },
      }).answers,
    ).toEqual({
      ...base,
      has_recorder: true,
      recorder_channels: 8,
      colour_at_night: true,
      audio: true,
      priorities: ["quality", "budget"],
    });
    expect(
      parseState({
        answers: {
          ...base,
          has_recorder: "yes",
          recorder_channels: 8,
          audio: 1,
          priorities: "budget",
        },
      }).answers,
    ).toEqual(base);
    // Channels only count with an own recorder, and only real sizes.
    expect(
      parseState({ answers: { ...base, has_recorder: true, recorder_channels: 7 } }).answers,
    ).toEqual({ ...base, has_recorder: true });
  });

  it("orders priorities by tap and takes one out on a second tap", () => {
    expect(togglePriority([], "quality")).toEqual(["quality"]);
    expect(togglePriority(["quality"], "budget")).toEqual(["quality", "budget"]);
    expect(togglePriority(["quality", "budget"], "quality")).toEqual(["budget"]);
  });
});

describe("site survey (admin: off | free | paid)", () => {
  const priced = (survey: BuildResult["survey"]) => ({ survey }) as BuildResult;

  it("is offered when free or paid with a fee; off or nothing priced is not", () => {
    expect(surveyOffered([null, priced({ mode: "free", fee: null })])?.mode).toBe("free");
    expect(surveyOffered([priced({ mode: "paid", fee: 1500 })])?.fee).toBe(1500);
    expect(surveyOffered([priced({ mode: "paid", fee: null })])).toBeNull();
    expect(surveyOffered([priced({ mode: "off", fee: null })])).toBeNull();
    expect(surveyOffered([null, null])).toBeNull();
  });

  it("a factory tile opens the survey card only when the hub shows it", () => {
    expect(placeTileTarget({ package: "factory" }, "/cctv", true, true)).toBe(
      "/package-builder#package-factory",
    );
    expect(placeTileTarget({ package: "factory" }, "/cctv", true, false)).toBe("/package-builder");
    expect(placeTileTarget({ package: "factory" }, "/cctv", false, true)).toBe("/cctv");
  });
});

describe("cable length per camera (issue 1340)", () => {
  it("round-trips cable_m_per_camera through ?p= and drops out-of-range values", () => {
    const state = {
      answers: {
        place: "home" as const,
        cameras: { indoor: 2, outdoor: 2 },
        cable_m_per_camera: 40,
      },
      picks: {},
      step: 6,
    };
    expect(decodeState(encodeState(state))).toEqual(state);
    for (const bad of [0, 4, 101, 25.5, -10, "30"]) {
      expect(
        parseState({
          answers: { place: "home", cameras: { indoor: 2, outdoor: 2 }, cable_m_per_camera: bad },
        }).answers.cable_m_per_camera,
      ).toBeUndefined();
    }
    expect(
      parseState({
        answers: { place: "home", cameras: { indoor: 2, outdoor: 2 }, cable_m_per_camera: 5 },
      }).answers.cable_m_per_camera,
    ).toBe(5);
    expect(
      parseState({
        answers: { place: "home", cameras: { indoor: 2, outdoor: 2 }, cable_m_per_camera: 100 },
      }).answers.cable_m_per_camera,
    ).toBe(100);
  });
});

describe("chosenAnswers (a result priced for older answers never shows the old choice)", () => {
  it("keeps only what the shopper set among the answers the steps show", () => {
    expect(
      chosenAnswers({
        place: "home",
        cameras: { indoor: 3, outdoor: 2 },
        system: "ip",
        target_days: 15,
      }),
    ).toEqual({ system: "ip", target_days: 15 });
  });

  it("is empty when the shopper set none of them", () => {
    expect(chosenAnswers({ place: "shop", cameras: { indoor: 1, outdoor: 0 } })).toEqual({});
  });
});

describe("byMetre (issue 1377)", () => {
  it("cable and conduit are sold by the metre; parts are not", () => {
    expect(byMetre("cable")).toBe(true);
    expect(byMetre("conduit")).toBe(true);
    expect(byMetre("camera")).toBe(false);
    expect(byMetre("balun")).toBe(false);
  });
});

describe("camera list (issue 1376)", () => {
  const cam = (id: string, mp: number, brand: string, night = false): Option => ({
    product_id: `p_${id}`,
    variant_id: id,
    title: id,
    path: `/${id}`,
    thumbnail: null,
    brand,
    price: 1000,
    stock: "in",
    disabled: false,
    attributes: { resolution_mp: mp, ...(night ? { night_colour: true } : {}) },
    price_difference: 0,
  });
  const list = [
    ...Array.from({ length: 10 }, (_, i) => cam(`h${i}`, 2, "Hikvision")),
    cam("u4", 4, "Uniview"),
    cam("d5", 5, "Dahua", true),
  ];

  it("System comes before Cameras", () => {
    expect(STEPS.indexOf("system")).toBeLessThan(STEPS.indexOf("cameras"));
  });

  it("shows the first 8, all when asked", () => {
    expect(cameraView(list, NO_CAMERA_FILTERS, null, false)).toMatchObject({ matching: 12 });
    expect(cameraView(list, NO_CAMERA_FILTERS, null, false).shown).toHaveLength(8);
    expect(cameraView(list, NO_CAMERA_FILTERS, null, true).shown).toHaveLength(12);
  });

  it("the current pick always shows, even beyond the first 8 or filtered out", () => {
    const { shown } = cameraView(list, { ...NO_CAMERA_FILTERS, brand: "Uniview" }, "d5", false);
    expect(shown.map((o) => o.variant_id)).toEqual(["d5", "u4"]);
  });

  it("filters by resolution band, brand and colour at night", () => {
    const ids = (f: Partial<typeof NO_CAMERA_FILTERS>) =>
      cameraView(list, { ...NO_CAMERA_FILTERS, ...f }, null, true).shown.map((o) => o.variant_id);
    expect(ids({ mp: "4" })).toEqual(["u4"]);
    expect(ids({ mp: "high" })).toEqual(["d5"]);
    expect(ids({ mp: "low" })).toHaveLength(10);
    expect(ids({ night: true })).toEqual(["d5"]);
    expect(ids({ brand: "Dahua", mp: "low" })).toEqual([]);
  });

  it("offers only the chips the list can use, brands by count", () => {
    expect(cameraFilterChoices(list)).toEqual({
      mp: ["low", "4", "high"],
      brands: ["Hikvision", "Dahua", "Uniview"],
      night: true,
      channels: [],
    });
  });
});
