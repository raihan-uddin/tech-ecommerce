import { describe, expect, it } from "vitest";
import { blockedUserAgents, CRAWLERS } from "../src/robots.ts";
import { validateSetting } from "../src/settings.ts";

describe("robots setting (issue 520)", () => {
  it("accepts known crawler ids only, without duplicates", () => {
    expect(validateSetting("robots", { blocked: [] })).toEqual({
      ok: true,
      value: { blocked: [] },
    });
    expect(validateSetting("robots", { blocked: ["gptbot", "gptbot", "ccbot"] })).toEqual({
      ok: true,
      value: { blocked: ["gptbot", "ccbot"] },
    });
    expect(validateSetting("robots", { blocked: ["evilbot"] }).ok).toBe(false);
    expect(validateSetting("robots", { blocked: ["gptbot"], extra: 1 }).ok).toBe(false);
  });

  it("maps ids to robots.txt user agents in registry order", () => {
    expect(blockedUserAgents(["ccbot", "gptbot", "nope"])).toEqual(["GPTBot", "CCBot"]);
    expect(blockedUserAgents(undefined)).toEqual([]);
  });

  it("keeps every id and user agent unique", () => {
    expect(new Set(CRAWLERS.map((c) => c.id)).size).toBe(CRAWLERS.length);
    expect(new Set(CRAWLERS.map((c) => c.userAgent)).size).toBe(CRAWLERS.length);
  });
});
