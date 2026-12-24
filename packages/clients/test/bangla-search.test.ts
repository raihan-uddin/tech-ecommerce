import { describe, expect, it } from "vitest";
import { BANGLA_NUMBER_SYNONYMS, banglaQuery, banglaWords } from "../src/bangla-search.ts";

describe("Bangla text in search (issue 1714)", () => {
  it("indexed words: no Latin word or digit, so no English query can match them", () => {
    expect(banglaWords("ইউনিভিউ IPC2126-4MP 4 মেগাপিক্সেল (বুলেট) Wi-Fi ক্যামেরা, 2.8 mm 16টি")).toBe(
      "ইউনিভিউ ৪ মেগাপিক্সেল বুলেট ক্যামেরা টি",
    );
    expect(banglaWords("Hikvision DS-2CD 4MP")).toBeUndefined();
  });

  it("query: numbers in Bangla digits, as they are indexed", () => {
    expect(banglaQuery("ডাহুয়া 4 মেগাপিক্সেল ডোম")).toBe("ডাহুয়া ৪ মেগাপিক্সেল ডোম");
    expect(banglaQuery("4 চ্যানেল DVR")).toBe("৪ চ্যানেল DVR");
    expect(banglaQuery("512 জিবি মেমোরি")).toBe("৫১২ জিবি মেমোরি");
  });

  it("query: left as typed where folding would lose an English title", () => {
    for (const q of [
      "8 port switch", // no Bangla letter
      "ক্যামেরা 4", // the last word matches by prefix: 4MP
      "5864 মডেল", // no synonym leads back to the Latin number
      "2 TB হার্ডডিস্ক", // before a Latin unit: 2TB
      "4 MP ক্যামেরা",
      "4MP ক্যামেরা",
      "2.8 mm ক্যামেরা",
      "DS-7104 ডিভিআর",
    ]) {
      expect(banglaQuery(q)).toBe(q);
    }
  });

  it("drops zero-width joiners on both sides, only in Bangla text", () => {
    const ram = "র্যাম";
    for (const typed of ["র\u200d্যাম", "র\u200c্যাম", ram]) {
      expect(banglaWords(typed)).toBe(ram);
      expect(banglaQuery(typed)).toBe(ram);
    }
    expect(banglaQuery("wi\u200cfi")).toBe("wi\u200cfi");
  });

  it("synonyms go from Bangla numbers to Latin ones, never back", () => {
    expect(BANGLA_NUMBER_SYNONYMS).toMatchObject({ "০": ["0"], "৪": ["4"], "১০৮০": ["1080"] });
    for (const [from, to] of Object.entries(BANGLA_NUMBER_SYNONYMS)) {
      expect(from).toMatch(/^[০-৯]+$/);
      expect(to.join()).toMatch(/^\d+$/);
    }
  });
});
