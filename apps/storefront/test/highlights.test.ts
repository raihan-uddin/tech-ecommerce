import { describe, expect, it } from "vitest";
import { serviceHighlights, TRUST_KINDS } from "../src/components/highlights.ts";

// Footer band and home trust strip (issue 140): the store's claims from admin settings.
const t = ((key: string, v?: { amount?: string }) =>
  v?.amount && key.endsWith("Text")
    ? `t:${key}(${v.amount})`
    : `t:${key}`) as unknown as Parameters<typeof serviceHighlights>[3];
const titles = (list: ReturnType<typeof serviceHighlights>) => list.map((h) => h.title);

describe("serviceHighlights", () => {
  it("default copy until the store saves its own; installation only for clients that install", () => {
    const policy = { support: { return_policy_summary: { en: "Our policy" } } };
    expect(titles(serviceHighlights(policy, "en", true, t))).toEqual([
      "t:deliveryTitle",
      "t:warrantyTitle",
      // Returns are parked: warranty support instead (issue 1281), with or without a policy.
      "t:warrantySupportTitle",
      "t:installTitle",
      "t:supportTitle",
    ]);
    expect(titles(serviceHighlights(null, "en", true, t))).toContain("t:warrantySupportTitle");
    expect(titles(serviceHighlights(policy, "en", true, t))).not.toContain("t:returnsTitle");
    // No return policy in admin: no returns promise (review of #946), e.g. saved highlights.
    expect(
      titles(
        serviceHighlights(
          {
            support: { return_policy_summary: { en: " " } },
            highlights: [{ kind: "returns", title: { en: "t:returnsTitle" } }],
          },
          "en",
          true,
          t,
        ),
      ),
    ).not.toContain("t:returnsTitle");
    expect(titles(serviceHighlights({ highlights: [] }, "en", false, t))).not.toContain(
      "t:installTitle",
    );
    expect(serviceHighlights(null, "en", true, t)[0]?.text).toBe("t:deliveryText");
  });

  it("claims as admin saves them ({ en, bn }): Bangla on /bn, English when it is missing", () => {
    const settings = {
      highlights: [
        { en: "Official warranty", bn: "অফিশিয়াল ওয়ারেন্টি" },
        { en: "Pickup" },
        { en: "" },
      ],
    };
    expect(titles(serviceHighlights(settings, "en", true, t))).toEqual([
      "Official warranty",
      "Pickup",
    ]);
    expect(titles(serviceHighlights(settings, "bn", true, t))).toEqual([
      "অফিশিয়াল ওয়ারেন্টি",
      "Pickup",
    ]);
  });

  // Home trust strip (198:91, issue 880): every promise follows the shop's settings.
  const policy = { en: "Our replacement policy" };
  const trust = (
    settings: Parameters<typeof serviceHighlights>[0],
    freeOver?: unknown,
    installation = true,
  ) => serviceHighlights(settings, "en", installation, t, { kinds: TRUST_KINDS, freeOver });

  it("trust strip: free delivery only with a threshold above 0", () => {
    expect(titles(trust(null, 5000))[0]).toBe("t:freeDeliveryTitle");
    expect(trust(null, 5000)[0]!.text).toBe("t:freeDeliveryText(৳5,000)");
    for (const none of [undefined, 0, "5000"])
      expect(titles(trust(null, none))[0]).toBe("t:deliveryTitle");
  });

  it("trust strip: replacement only with a return policy, days and survey area from settings", () => {
    const full = {
      support: {
        return_policy_summary: policy,
        return_period_days: 7,
        survey_area: { en: "Dhaka city & nearby" },
      },
    };
    expect(titles(trust(full, 5000))).toEqual([
      "t:freeDeliveryTitle",
      "t:genuineTitle",
      "t:installTitle",
      "t:replacementDaysTitle",
      "t:surveyTitle",
    ]);
    expect(trust(full)[4]!.text).toBe("Dhaka city & nearby");
    // Policy without days or area: no number, no area.
    const bare = trust({ support: { return_policy_summary: policy } });
    expect(titles(bare)).toContain("t:replacementTitle");
    expect(bare.find((h) => h.title === "t:surveyTitle")!.text).toBeUndefined();
    // No policy: no replacement promise. A client that does not install: no install or survey.
    expect(titles(trust(null, undefined, false))).toEqual(["t:deliveryTitle", "t:genuineTitle"]);
  });
});
