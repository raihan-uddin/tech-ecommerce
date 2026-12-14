import { describe, expect, it } from "vitest";
import { aiReferralSource } from "../src/lib/ai-referral.ts";
import { gtagQueue } from "../src/lib/consent.ts";

// #561: visits from AI answer engines get their own `ai_source` so GA4 can group them.

describe("aiReferralSource", () => {
  it("names the engine from the referrer, including subdomains and old hosts", () => {
    expect(aiReferralSource("https://chatgpt.com/", "")).toBe("chatgpt.com");
    expect(aiReferralSource("https://chat.openai.com/c/123", "")).toBe("chatgpt.com");
    expect(aiReferralSource("https://www.perplexity.ai/search?q=x", "")).toBe("perplexity.ai");
    expect(aiReferralSource("https://gemini.google.com/app", "")).toBe("gemini.google.com");
    expect(aiReferralSource("https://bard.google.com/", "")).toBe("gemini.google.com");
    expect(aiReferralSource("https://copilot.microsoft.com/", "")).toBe("copilot.microsoft.com");
    expect(aiReferralSource("https://CLAUDE.AI/chat/1", "")).toBe("claude.ai");
    expect(aiReferralSource("https://chat.deepseek.com/", "")).toBe("deepseek.com");
  });

  it("falls back to utm_source when the referrer is stripped", () => {
    expect(aiReferralSource("", "?utm_source=chatgpt.com")).toBe("chatgpt.com");
    expect(aiReferralSource(null, "?utm_source=perplexity")).toBe("perplexity.ai");
    expect(aiReferralSource(undefined, "utm_source=chatgpt&utm_medium=x")).toBe("chatgpt.com");
  });

  it("is null for search engines, social sites, other Google pages and look-alikes", () => {
    for (const ref of [
      "https://www.google.com/",
      "https://www.bing.com/search?q=x",
      "https://www.facebook.com/",
      "https://notchatgpt.com/",
      "https://chatgpt.com.evil.example/",
      "not a url",
    ]) {
      expect(aiReferralSource(ref, "")).toBeNull();
    }
    expect(aiReferralSource("", "?utm_source=google")).toBeNull();
    expect(aiReferralSource("", "?utm_source=newsletter")).toBeNull();
    expect(aiReferralSource("", "")).toBeNull();
  });

  it("ignores the shop's own pages as a referrer", () => {
    expect(aiReferralSource("https://shop.test/x", "?utm_source=chatgpt.com", "shop.test")).toBe(
      "chatgpt.com",
    );
    expect(aiReferralSource("https://shop.test/x", "", "shop.test")).toBeNull();
  });
});

describe("gtagQueue with an AI source", () => {
  it("sets ai_source before config and sends one ai_referral event after it", () => {
    const q = gtagQueue("G-ABC123XYZ9", "granted", "perplexity.ai");
    expect(q.map((c) => c[0])).toEqual(["consent", "consent", "js", "set", "config", "event"]);
    expect(q[3]).toEqual(["set", { ai_source: "perplexity.ai" }]);
    expect(q[5]).toEqual(["event", "ai_referral", { ai_source: "perplexity.ai" }]);
  });

  it("adds nothing for other visits", () => {
    expect(gtagQueue("G-ABC123XYZ9", "granted", null)).toHaveLength(4);
    expect(gtagQueue("G-ABC123XYZ9", null, null)).toHaveLength(3);
  });
});
