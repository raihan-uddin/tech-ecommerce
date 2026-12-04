import { describe, expect, it } from "vitest";
import { serviceHighlights } from "../src/components/highlights.ts";

// Footer band and home trust strip (issue 140): the store's claims from admin settings.
const t = ((key: string) => `t:${key}`) as unknown as Parameters<typeof serviceHighlights>[3];
const titles = (list: ReturnType<typeof serviceHighlights>) => list.map((h) => h.title);

describe("serviceHighlights", () => {
  it("default copy until the store saves its own; installation only for clients that install", () => {
    const policy = { support: { return_policy_summary: { en: "Our policy" } } };
    expect(titles(serviceHighlights(policy, "en", true, t))).toEqual([
      "t:deliveryTitle",
      "t:warrantyTitle",
      "t:returnsTitle",
      "t:installTitle",
      "t:supportTitle",
    ]);
    // No return policy in admin: no returns promise (review of #946).
    expect(titles(serviceHighlights(null, "en", true, t))).not.toContain("t:returnsTitle");
    expect(
      titles(serviceHighlights({ support: { return_policy_summary: { en: " " } } }, "en", true, t)),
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
});
