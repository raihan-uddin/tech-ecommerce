import type { BuildResult } from "@technova/clients/builder";
import { formatNumber } from "@technova/ui";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { picksOf } from "../src/lib/builder/cart-package.ts";
import { parseState } from "../src/lib/builder/state.ts";
import bn from "../messages/bn.json" with { type: "json" };
import en from "../messages/en.json" with { type: "json" };

// Camera groups (#1344): a camera pick names its group (indoor/outdoor) in the link and the cart.

describe("camera picks by group", () => {
  it("a shared link keeps each pick's group and drops an unknown one", () => {
    const s = parseState({
      answers: { place: "home", cameras: { indoor: 2, outdoor: 2 } },
      picks: {
        cameras: [
          { variant_id: "var_a", quantity: 2, mount: "indoor" },
          { variant_id: "var_b", quantity: 2, mount: "roof" },
        ],
      },
    });
    expect(s.picks.cameras).toEqual([
      { variant_id: "var_a", quantity: 2, mount: "indoor" },
      { variant_id: "var_b", quantity: 2 },
    ]);
  });

  it("the picks of a priced package keep the group of each camera line", () => {
    const line = (variant_id: string, quantity: number, mount?: "indoor" | "outdoor") => ({
      role: "camera" as const,
      variant_id,
      quantity,
      ...(mount ? { mount } : {}),
    });
    const result = {
      lines: [line("var_a", 2, "indoor"), line("var_b", 2, "outdoor")],
    } as unknown as BuildResult;
    expect(picksOf(result).cameras).toEqual([
      { variant_id: "var_a", quantity: 2, mount: "indoor" },
      { variant_id: "var_b", quantity: 2, mount: "outdoor" },
    ]);
    const one = { lines: [line("var_a", 4)] } as unknown as BuildResult;
    expect(picksOf(one).cameras).toEqual([{ variant_id: "var_a", quantity: 4 }]);
  });

  it("group and badge texts exist in EN and বাংলা with Latin digits", () => {
    for (const key of [
      "camerasPick",
      "camerasPickText",
      "camerasGroup",
      "badge_best_match",
      "badge_best_value",
      "badge_lowest_price",
      "badge_best_value_sold",
    ] as const) {
      expect(en.builder[key]).toBeTruthy();
      expect(bn.builder[key]).toBeTruthy();
      expect(bn.builder[key]).not.toMatch(/[০-৯]/);
    }
  });
});

describe("units sold on the Best value badge (issue 1439)", () => {
  it("reads 'Best value · N sold' / 'সেরা ভ্যালু · Nটি বিক্রি' with Latin digits", () => {
    const say = (locale: "en" | "bn") =>
      createTranslator({ locale, messages: locale === "en" ? en : bn, namespace: "builder" })(
        "badge_best_value_sold",
        { n: formatNumber(1382) },
      );
    expect(say("en")).toBe("Best value · 1,382 sold");
    expect(say("bn")).toBe("সেরা ভ্যালু · 1,382টি বিক্রি");
  });
});
