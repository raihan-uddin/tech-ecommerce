import { describe, expect, it, vi } from "vitest";
import {
  canonicalPath,
  charCount,
  fitsChars,
  lengthCheck,
  safeOgImage,
  seriesLink,
  specPdfUrl,
  STORED_UNITS_PER_CHAR,
  textChars,
  frameUrl,
  mp4Url,
  ownMediaHost,
  productVideo,
  validGtin,
  vimeoVideoId,
  youtubeVideoId,
} from "../src/content-rules.ts";
import { CONTENT_LIMITS, dhakaToday, validateContent } from "../src/content.ts";

const ok = (kind: Parameters<typeof validateContent>[0], value: unknown) => {
  const r = validateContent(kind, value);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
const bad = (kind: Parameters<typeof validateContent>[0], value: unknown) => {
  const r = validateContent(kind, value);
  expect(r.ok).toBe(false);
  return r.ok ? "" : r.error;
};

describe("read rules shared with the storefront", () => {
  it("og image: an https link or a path on the site, nothing else", () => {
    expect(safeOgImage("/media/a.jpg")).toBe("/media/a.jpg");
    expect(safeOgImage(" https://cdn.example.com/a.jpg ")).toBe("https://cdn.example.com/a.jpg");
    for (const v of ["http://x.com/a.jpg", "//x.com/a.jpg", "javascript:alert(1)", "a.jpg", ""]) {
      expect(safeOgImage(v)).toBeUndefined();
    }
  });

  it("spec sheet: only an https link to a .pdf file", () => {
    expect(specPdfUrl("https://cdn.example.com/sheet.PDF?v=2")).toBe(
      "https://cdn.example.com/sheet.PDF?v=2",
    );
    for (const v of ["http://x.com/a.pdf", "https://x.com/a.html", "/a.pdf", "x"]) {
      expect(specPdfUrl(v)).toBeNull();
    }
  });
});

describe("counting characters as a reader sees them (issue 304)", () => {
  it("ASCII: one per letter, spaces included", () => {
    expect(charCount("")).toBe(0);
    expect(charCount("Dahua 2MP camera")).toBe(16);
  });

  it("Bangla: a letter with its vowel sign, and a conjunct, is one character", () => {
    // ক্যা · মে · রা (8 code points)
    expect(textChars("ক্যামেরা")).toEqual(["ক্যা", "মে", "রা"]);
    expect(charCount("কি")).toBe(1);
    expect(charCount("ক্ষ")).toBe(1);
    expect(charCount("স্ত্রী")).toBe(1);
    expect(textChars("নিরাপত্তা")).toEqual(["নি", "রা", "প", "ত্তা"]);
    // A hasanta at the end of a word joins nothing; a word space is its own character.
    expect(textChars("হক্ ক")).toEqual(["হ", "ক্", " ", "ক"]);
    expect(charCount("আইপি ক্যামেরা ৪ মেগাপিক্সেল")).toBe(15);
  });

  it("keeps a conjunct whole where the browser's Unicode data would split it", async () => {
    // Older ICU breaks after a hasanta: "ক্" + "ষ".
    const older = { segment: () => ["ক্", "ষ", " ", "ত্\u200D", "ব", "ক্", " ", "ক"] };
    vi.stubGlobal("Intl", {
      ...Intl,
      Segmenter: function () {
        return { segment: () => older.segment().map((segment) => ({ segment })) };
      },
    });
    vi.resetModules();
    const rules = await import("../src/content-rules.ts");
    expect(rules.textChars("ignored")).toEqual(["ক্ষ", " ", "ত্\u200Dব", "ক্", " ", "ক"]);
    vi.unstubAllGlobals();
  });

  it("joins conjuncts itself when the runtime's segmenter does not: the same count", async () => {
    // The real segmenter, made to break after every hasanta as older Unicode data does.
    const native = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    const afterHasanta = /(?<=\u09CD(?:\u200D|\u09BC)*)(?=[\u0995-\u09B9\u09DC\u09DD\u09DF])/;
    let split = 0;
    vi.stubGlobal("Intl", {
      ...Intl,
      Segmenter: function () {
        return {
          segment: (text: string) =>
            Array.from(native.segment(text)).flatMap(({ segment }) => {
              const parts = segment.split(afterHasanta);
              split += parts.length - 1;
              return parts.map((part) => ({ segment: part }));
            }),
        };
      },
    });
    vi.resetModules();
    const rules = await import("../src/content-rules.ts");
    const texts = [
      "ক্ষ",
      "ন্ত্র",
      "স্ত্রী",
      "নিরাপত্তা ক্যামেরা",
      "আইপি ক্যামেরা ৪ মেগাপিক্সেল",
      "ত্\u200Dব",
      "হক্ ক",
      "ন্ত্র".repeat(120),
      "Dahua ক্যামেরা 📷 👨‍👩‍👧",
    ];
    try {
      for (const text of texts) {
        expect(rules.textChars(text), text).toEqual(textChars(text));
        expect(rules.charCount(text), text).toBe(charCount(text));
      }
      expect(rules.charCount("ন্ত্র".repeat(120))).toBe(120);
      // The stub did split conjuncts: the joining under test is the helper's own.
      expect(split).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  describe("a browser without Intl.Segmenter (Firefox before 125)", () => {
    const FAMILY = "👨‍👩‍👧‍👦";
    const same = [
      "",
      "Dahua 2MP camera",
      "কি",
      "ক্ষ",
      "ন্ত্র",
      "স্ত্রী",
      "ক্যামেরা",
      "নিরাপত্তা",
      "হক্ ক",
      "ত্\u200Dব",
      "আইপি ক্যামেরা ৪ মেগাপিক্সেল",
      "📷",
      "a📷b",
      FAMILY,
      "👍🏽",
      "❤️",
      "cafe\u0301",
      "ন্ত্র".repeat(120),
      FAMILY.repeat(20) + "x".repeat(30),
    ];
    const without = async (intl: unknown) => {
      vi.stubGlobal("Intl", intl);
      vi.resetModules();
      return import("../src/content-rules.ts");
    };
    const restore = () => {
      vi.unstubAllGlobals();
      vi.resetModules();
    };

    it("does not throw, and counts these texts as the server does", async () => {
      const rules = await without({ ...Intl, Segmenter: undefined });
      try {
        for (const text of same) {
          expect(rules.charCount(text), text).toBe(charCount(text));
          for (const max of [10, 60, 120]) {
            expect(rules.fitsChars(text, max), text).toBe(fitsChars(text, max));
            expect(rules.lengthCheck(text, { shown: 60, max }), text).toEqual(
              lengthCheck(text, { shown: 60, max }),
            );
          }
        }
        expect(rules.textChars("ক্যামেরা")).toEqual(["ক্যা", "মে", "রা"]);
        // A known gap: a flag is two here and one on the server (the admin is then the stricter).
        expect(rules.charCount("🇧🇩")).toBe(2);
      } finally {
        restore();
      }
    });

    it("does not throw without Intl at all, or with a segmenter that fails", async () => {
      try {
        expect((await without(undefined)).charCount("ক্ষ 📷")).toBe(3);
        const failing = {
          ...Intl,
          Segmenter: function () {
            throw new Error("no segmenter here");
          },
        };
        expect((await without(failing)).charCount("ক্ষ 📷")).toBe(3);
        const broken = {
          ...Intl,
          Segmenter: function () {
            return {
              segment: () => {
                throw new Error("cannot segment");
              },
            };
          },
        };
        expect((await without(broken)).charCount("ক্ষ 📷")).toBe(3);
      } finally {
        restore();
      }
    });
  });

  it("emoji, ZWJ sequences, flags and skin tones are one each", () => {
    expect("📷".length).toBe(2);
    expect(charCount("📷")).toBe(1);
    expect("👨‍👩‍👧".length).toBe(8);
    expect(charCount("👨‍👩‍👧")).toBe(1);
    expect(charCount("🇧🇩")).toBe(1);
    expect(charCount("👍🏽")).toBe(1);
    expect(charCount("a📷b")).toBe(3);
  });

  it("a letter with a combining mark is one, composed or not", () => {
    expect(charCount("e\u0301")).toBe(1);
    expect(charCount("\u00e9")).toBe(1);
    expect(charCount("cafe\u0301")).toBe(4);
  });

  it("fits: by characters, with a ceiling on what is stored", () => {
    expect(fitsChars("x".repeat(10), 10)).toBe(true);
    expect(fitsChars("x".repeat(11), 10)).toBe(false);
    // 10 conjuncts are 30 code units: more than 10 units, still 10 characters.
    expect(fitsChars("ক্ষ".repeat(10), 10)).toBe(true);
    expect(fitsChars("ক্ষ".repeat(11), 10)).toBe(false);
    // One "character" with a pile of marks is refused although it counts as one.
    const stacked = "e" + "\u0301".repeat(10 * STORED_UNITS_PER_CHAR);
    expect(charCount(stacked)).toBe(1);
    expect(fitsChars(stacked, 10)).toBe(false);
  });
});

describe("length check: the counter's tone and the save rule are one function (issue 1648)", () => {
  const title = { shown: 60, max: 120 };
  const refused = (max: number, value: string) => !fitsChars(value, max);

  it("fine to the recommended length, a warning above it, an error above the limit", () => {
    expect(lengthCheck("", title)).toEqual({ count: 0, tone: "ok" });
    expect(lengthCheck("x".repeat(60), title)).toEqual({ count: 60, tone: "ok" });
    expect(lengthCheck("x".repeat(61), title)).toEqual({ count: 61, tone: "warn" });
    expect(lengthCheck("x".repeat(120), title)).toEqual({ count: 120, tone: "warn" });
    expect(lengthCheck("x".repeat(121), title)).toEqual({
      count: 121,
      tone: "error",
      over: "chars",
    });
    // A hard limit only, and no limit at all.
    expect(lengthCheck("x".repeat(120), { max: 120 })).toEqual({ count: 120, tone: "ok" });
    expect(lengthCheck("x".repeat(121), { max: 120 }).tone).toBe("error");
    expect(lengthCheck("x".repeat(9999), {})).toEqual({ count: 9999, tone: "ok" });
  });

  it("an error at the stored-size ceiling too, where the count alone looks fine", () => {
    // 120 characters, 600 stored units: more than 120 characters may need.
    const conjuncts = "ন্ত্র".repeat(120);
    expect(refused(120, conjuncts)).toBe(true);
    expect(lengthCheck(conjuncts, title)).toEqual({ count: 120, tone: "error", over: "stored" });
    // 20 family emoji and 30 letters: 50 characters, 250 stored units, at a limit of 60.
    const families = "👨‍👩‍👧‍👦".repeat(20) + "x".repeat(30);
    expect(refused(60, families)).toBe(true);
    expect(lengthCheck(families, { max: 60 })).toEqual({
      count: 50,
      tone: "error",
      over: "stored",
    });
    expect(lengthCheck(families, { shown: 60, max: 60 }).tone).toBe("error");
  });

  it("is an error exactly when the save refuses the text", () => {
    const texts = [
      "x".repeat(60),
      "x".repeat(121),
      "ক্যা".repeat(70),
      "ক্যা".repeat(120),
      "ক্যা".repeat(121),
      "ন্ত্র".repeat(96),
      "ন্ত্র".repeat(97),
      "ন্ত্র".repeat(120),
      "👨‍👩‍👧‍👦".repeat(20) + "x".repeat(30),
      "e" + "\u0301".repeat(500),
    ];
    for (const value of texts) {
      const saved = validateContent("product_seo", { seo_title: value }).ok;
      expect(lengthCheck(value, title).tone === "error", `${value.length} units`).toBe(!saved);
      expect(refused(120, value)).toBe(!saved);
    }
  });
});

describe("product SEO patch", () => {
  it("a length limit counts characters, not code units: Bangla and emoji get the same room", () => {
    const max = CONTENT_LIMITS.seo_title;
    const bn = "ক্যা".repeat(max);
    expect(bn.length).toBe(max * 4);
    expect(ok("product_seo", { seo_title_bn: bn })).toEqual({ seo_title_bn: bn });
    expect(bad("product_seo", { seo_title_bn: bn + "ক" })).toContain("seo_title_bn");
    expect(ok("product_seo", { seo_title: "📷".repeat(max) })).toBeTruthy();
    expect(bad("product_seo", { seo_title: "📷".repeat(max + 1) })).toContain("seo_title");
    expect(bad("product_seo", { seo_title: "e" + "\u0301".repeat(max * 4) })).toContain(
      "seo_title",
    );
  });

  it("keeps only the keys sent, trimmed to one line; an empty string clears", () => {
    expect(
      ok("product_seo", {
        seo_title: "  Best\n 4MP  camera ",
        seo_description_bn: "",
        og_image: "",
      }),
    ).toEqual({ seo_title: "Best 4MP camera", seo_description_bn: "", og_image: "" });
  });

  it("refuses what the storefront would ignore: long text, unsafe image links", () => {
    expect(bad("product_seo", { seo_title: "x".repeat(CONTENT_LIMITS.seo_title + 1) })).toContain(
      "seo_title",
    );
    expect(ok("product_seo", { seo_title: "x".repeat(CONTENT_LIMITS.seo_title) })).toBeTruthy();
    expect(
      bad("product_seo", { seo_description_bn: "x".repeat(CONTENT_LIMITS.seo_description + 1) }),
    ).toContain("seo_description_bn");
    for (const og_image of ["http://x.com/a.jpg", "javascript:alert(1)", "//x.com/a.jpg"]) {
      expect(bad("product_seo", { og_image })).toContain("og_image");
    }
    expect(ok("product_seo", { og_image: "/media/a.jpg" })).toEqual({ og_image: "/media/a.jpg" });
  });

  it("refuses HTML, unknown keys, wrong types and an empty body", () => {
    expect(bad("product_seo", { seo_title: "<b>Best</b>" })).toContain("plain text");
    expect(ok("product_seo", { seo_title: "Range < 10 m & > 5 m" })).toBeTruthy();
    expect(bad("product_seo", { seo_noindex: true })).toContain("seo_noindex");
    expect(bad("product_seo", { seo_title: 5 })).toContain("seo_title");
    expect(bad("product_seo", {})).toContain("at least one");
    expect(bad("product_seo", null)).toBeTruthy();
  });
});

describe("product content patch", () => {
  it("lists of one-line notes, a Bangla summary, handles and a PDF link", () => {
    expect(
      ok("product_content", {
        pros: [" Sharp at night ", "Easy\nsetup"],
        cons: [],
        summary_bn: " ভালো ক্যামেরা ",
        compare_with: ["cam-a", "cam-b"],
        spec_pdf: "https://cdn.example.com/sheet.pdf",
      }),
    ).toEqual({
      pros: ["Sharp at night", "Easy setup"],
      cons: [],
      summary_bn: "ভালো ক্যামেরা",
      compare_with: ["cam-a", "cam-b"],
      spec_pdf: "https://cdn.example.com/sheet.pdf",
    });
  });

  it("refuses blank items, too many, long ones, HTML and a link that is not an https PDF", () => {
    expect(bad("product_content", { pros: ["ok", "  "] })).toContain("pros");
    expect(
      bad("product_content", { cons: Array(CONTENT_LIMITS.list_items + 1).fill("x") }),
    ).toContain("cons");
    expect(
      bad("product_content", { in_box: ["x".repeat(CONTENT_LIMITS.list_item + 1)] }),
    ).toContain("in_box");
    expect(bad("product_content", { best_for: ["<script>x</script>"] })).toContain("plain text");
    expect(
      bad("product_content", { summary_bn: "x".repeat(CONTENT_LIMITS.summary + 1) }),
    ).toContain("summary_bn");
    for (const spec_pdf of ["http://x.com/a.pdf", "https://x.com/a.html", "/files/a.pdf"]) {
      expect(bad("product_content", { spec_pdf })).toContain("spec_pdf");
    }
    expect(bad("product_content", { compare_with: ["a", "b", "c", "d"] })).toContain(
      "compare_with",
    );
    expect(bad("product_content", { compare_with: ["a", "a"] })).toContain("twice");
    expect(bad("product_content", { price: 100 })).toContain("price");
  });

  it("Bangla name and description, warranty terms and the content mark (issue 303)", () => {
    expect(
      ok("product_content", {
        title_bn: "  ডাহুয়া ৪ মেগাপিক্সেল\nবুলেট ক্যামেরা ",
        description_bn: " প্রথম লাইন\n\nদ্বিতীয় লাইন ",
        warranty_text: " 2 years brand warranty. ",
        warranty_text_bn: "২ বছরের ব্র্যান্ড ওয়ারেন্টি।",
        content_status: "unique",
      }),
    ).toEqual({
      title_bn: "ডাহুয়া ৪ মেগাপিক্সেল বুলেট ক্যামেরা",
      description_bn: "প্রথম লাইন\n\nদ্বিতীয় লাইন",
      warranty_text: "2 years brand warranty.",
      warranty_text_bn: "২ বছরের ব্র্যান্ড ওয়ারেন্টি।",
      content_status: "unique",
    });
    // "" clears each of them.
    const clear = {
      title_bn: "",
      description_bn: "",
      warranty_text: "",
      warranty_text_bn: "",
      content_status: "",
    };
    expect(ok("product_content", clear)).toEqual(clear);
    expect(ok("product_content", { content_status: "distributor_copy" })).toEqual({
      content_status: "distributor_copy",
    });

    const tooLong: [string, number][] = [
      ["title_bn", CONTENT_LIMITS.product_title],
      ["description_bn", CONTENT_LIMITS.product_description],
      ["warranty_text", CONTENT_LIMITS.warranty_text],
      ["warranty_text_bn", CONTENT_LIMITS.warranty_text],
    ];
    for (const [key, max] of tooLong) {
      expect(ok("product_content", { [key]: "x".repeat(max) })).toHaveProperty(key);
      expect(bad("product_content", { [key]: "x".repeat(max + 1) })).toContain(key);
      // Stored HTML is refused, a script and an event handler alike.
      expect(bad("product_content", { [key]: "<script>alert(1)</script>" })).toContain(
        "plain text",
      );
      expect(bad("product_content", { [key]: '<img src=x onerror="alert(1)">' })).toContain(
        "plain text",
      );
    }
    // Lengths count characters as a reader sees them, as the admin counters do (issue 304):
    // a Bangla letter with its vowel sign is one, though it is stored as two.
    const max = CONTENT_LIMITS.product_title;
    expect(ok("product_content", { title_bn: "কি".repeat(max) })).toHaveProperty("title_bn");
    expect(bad("product_content", { title_bn: "কি".repeat(max + 1) })).toContain("title_bn");
    // `missing` is worked out from the description, never saved.
    for (const content_status of ["missing", "Unique", "copy", 1, null]) {
      expect(bad("product_content", { content_status })).toContain("content_status");
    }
  });

  it("saves text in Unicode's composed form (NFC), so one word has one spelling", () => {
    // "ো" typed as two vowel signs (U+09C7 U+09BE) is saved as the one sign U+09CB.
    const typed = "ক\u09c7\u09beড";
    const saved = "ক\u09cbড";
    expect(ok("product_content", { title_bn: typed, description_bn: typed })).toEqual({
      title_bn: saved,
      description_bn: saved,
    });
    expect(ok("product_seo", { seo_title_bn: typed })).toEqual({ seo_title_bn: saved });
    // Already composed text is unchanged.
    expect(ok("product_content", { warranty_text_bn: saved })).toEqual({ warranty_text_bn: saved });
  });

  it("bought together: up to 3 distinct handles; video: a YouTube link only (issue 907)", () => {
    expect(
      ok("product_content", {
        bought_with: ["nvr-8ch", "cat6"],
        video_url: " https://youtu.be/dQw4w9WgXcQ ",
      }),
    ).toEqual({ bought_with: ["nvr-8ch", "cat6"], video_url: "https://youtu.be/dQw4w9WgXcQ" });
    expect(ok("product_content", { video_url: "" })).toEqual({ video_url: "" });
    expect(
      ok("product_content", { video_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&si=abc" }),
    ).toEqual({ video_url: "https://youtu.be/dQw4w9WgXcQ" });
    expect(bad("product_content", { bought_with: ["a", "b", "c", "d"] })).toContain("bought_with");
    expect(bad("product_content", { bought_with: ["a", "a"] })).toContain("twice");
    for (const video_url of ["https://vimeo.com/123", "http://youtu.be/dQw4w9WgXcQ", "youtube"]) {
      expect(bad("product_content", { video_url })).toContain("video_url");
    }
  });
});

describe("product video and 360° view (issue 733)", () => {
  const frames = (n: number, host = "https://media.shop.test") =>
    Array.from({ length: n }, (_, i) => `${host}/360/frame-${i + 1}.webp`);

  it("video: YouTube, Vimeo or an .mp4 file; saved without tracking parameters", () => {
    expect(ok("product_content", { video_url: "https://vimeo.com/123456789?share=copy" })).toEqual({
      video_url: "https://vimeo.com/123456789",
    });
    expect(
      ok("product_content", { video_url: "https://player.vimeo.com/video/123456789" }),
    ).toEqual({
      video_url: "https://vimeo.com/123456789",
    });
    expect(ok("product_content", { video_url: "https://media.shop.test/v/demo.mp4" })).toEqual({
      video_url: "https://media.shop.test/v/demo.mp4",
    });
  });

  it("video: no other host, scheme or file, and nothing that could run script", () => {
    for (const video_url of [
      "https://evil.test/watch?v=dQw4w9WgXcQ",
      "https://vimeo.com.evil.test/123456789",
      "https://notvimeo.com/123456789",
      "http://media.shop.test/v/demo.mp4",
      "https://media.shop.test/v/demo.mov",
      "https://user:pass@media.shop.test/v/demo.mp4",
      "javascript:alert(1)//.mp4",
      "data:video/mp4;base64,AAAA",
      "//evil.test/x.mp4",
    ]) {
      expect(bad("product_content", { video_url })).toContain("video_url");
    }
  });

  it("360: 8 to 72 distinct photo files, or none to clear", () => {
    expect(ok("product_content", { view_360: frames(8) })).toEqual({ view_360: frames(8) });
    expect(ok("product_content", { view_360: [] })).toEqual({ view_360: [] });
    expect(bad("product_content", { view_360: frames(7) })).toContain("between 8 and 72");
    expect(bad("product_content", { view_360: frames(73) })).toContain("between 8 and 72");
    expect(bad("product_content", { view_360: [...frames(7), frames(1)[0]] })).toContain(
      "the same photo twice",
    );
    for (const frame of [
      "https://media.shop.test/360/a.gif",
      "https://media.shop.test/360/a.svg",
      "http://media.shop.test/360/a.jpg",
      "javascript:alert(1)//a.jpg",
      "data:image/png;base64,AAAA",
      "//evil.test/a.jpg",
    ]) {
      expect(bad("product_content", { view_360: [frame, ...frames(7)] })).toContain("view_360");
    }
  });

  it("read rules: the id, the file, and whose host serves it", () => {
    expect(vimeoVideoId("https://www.vimeo.com/123456789")).toBe("123456789");
    expect(vimeoVideoId("https://vimeo.com/channels/staff")).toBeNull();
    expect(productVideo("https://youtu.be/dQw4w9WgXcQ")).toEqual({
      kind: "youtube",
      id: "dQw4w9WgXcQ",
    });
    expect(productVideo("/media/demo.mp4")).toEqual({ kind: "mp4", src: "/media/demo.mp4" });
    expect(mp4Url("https://media.shop.test/a.MP4")).toBe("https://media.shop.test/a.MP4");
    expect(frameUrl("/media/360/a.WEBP")).toBe("/media/360/a.WEBP");
    // Real 360° photos are raster: no SVG.
    expect(frameUrl("/brand/logo-a.svg")).toBeNull();
    expect(frameUrl("https://media.shop.test/a.svg")).toBeNull();
    expect(frameUrl("https://media.shop.test/a.jpg?v=2")).toBe("https://media.shop.test/a.jpg?v=2");
    expect(ownMediaHost("https://media.shop.test/a.jpg", ["shop.test"])).toBe(true);
    expect(ownMediaHost("https://shop.test/a.jpg", ["shop.test"])).toBe(true);
    expect(ownMediaHost("/media/a.jpg", ["shop.test"])).toBe(true);
    expect(ownMediaHost("https://evilshop.test/a.jpg", ["shop.test"])).toBe(false);
    expect(ownMediaHost("https://shop.test.evil.test/a.jpg", ["shop.test"])).toBe(false);
    expect(ownMediaHost("//shop.test/a.jpg", ["shop.test"])).toBe(false);
  });
});

describe("product shop note and reviewed by (issue 1501)", () => {
  it("trims the note, collapses the reviewer's spaces and keeps a real date", () => {
    expect(
      ok("product_content", {
        take_note: " Tested in our showroom. ",
        take_note_bn: "ভালো",
        reviewed_by: "  Sales \n  team ",
        reviewed_at: " 2026-12-20 ",
      }),
    ).toEqual({
      take_note: "Tested in our showroom.",
      take_note_bn: "ভালো",
      reviewed_by: "Sales team",
      reviewed_at: "2026-12-20",
    });
  });

  it("an empty string clears each key", () => {
    const clear = { take_note: "", take_note_bn: "", reviewed_by: "", reviewed_at: "" };
    expect(ok("product_content", clear)).toEqual(clear);
  });

  it("refuses HTML, long text, a made-up date and a date after today in Dhaka", () => {
    expect(bad("product_content", { take_note: "<b>x</b>" })).toContain("plain text");
    expect(bad("product_content", { take_note_bn: "x".repeat(1001) })).toContain("take_note_bn");
    expect(bad("product_content", { reviewed_by: "x".repeat(121) })).toContain("reviewed_by");
    expect(bad("product_content", { reviewed_by: "<i>Sales</i>" })).toContain("plain text");
    // Issue 1736: the product page prints it, so the public name rule applies.
    expect(bad("product_content", { reviewed_by: "staff@example.test" })).toContain("email");
    for (const reviewed_at of ["2026-02-31", "2026-13-01", "20 Dec 2026", "২০২৬-১২-২০"]) {
      expect(bad("product_content", { reviewed_at })).toContain("real date");
    }
    expect(bad("product_content", { reviewed_at: "2999-01-01" })).toContain("not in the future");
  });

  it("uses the Dhaka date: just after Dhaka midnight a UTC evening date is already today", () => {
    vi.useFakeTimers();
    try {
      // 2026-12-20 19:00 UTC = 2026-12-21 01:00 in Dhaka.
      vi.setSystemTime(new Date("2026-12-20T19:00:00Z"));
      expect(dhakaToday()).toBe("2026-12-21");
      expect(ok("product_content", { reviewed_at: "2026-12-21" })).toEqual({
        reviewed_at: "2026-12-21",
      });
      expect(bad("product_content", { reviewed_at: "2026-12-22" })).toContain("not in the future");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("youtubeVideoId", () => {
  it("reads the id from the usual YouTube link forms", () => {
    for (const url of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com/watch?v=dQw4w9WgXcQ&t=30s",
      "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ?si=abc",
      "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    ]) {
      expect(youtubeVideoId(url)).toBe("dQw4w9WgXcQ");
    }
  });

  it("refuses other hosts, http, bad ids and non-strings", () => {
    for (const v of [
      "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://evil.com/watch?v=dQw4w9WgXcQ",
      "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtube.com/watch?v=short",
      "https://www.youtube.com/channel/dQw4w9WgXcQ",
      "javascript:alert(1)",
      "",
      42,
      null,
    ]) {
      expect(youtubeVideoId(v)).toBeNull();
    }
  });
});

describe("category content patch", () => {
  const faq = (qEn: string, aEn: string, qBn = "", aBn = "") => ({
    q: { en: qEn, bn: qBn },
    a: { en: aEn, bn: aBn },
  });

  it("note, intro, bottom block, FAQ and SEO overrides", () => {
    const value = ok("category_content", {
      name_bn: " আইপি  ক্যামেরা ",
      note: " Free  cable\nwith kits ",
      description: "Line one\nLine two ",
      description_bn: "",
      bottom_heading: { en: "About IP cameras", bn: "" },
      bottom_text: { en: "Two paragraphs.\n\nSecond.", bn: "" },
      faqs: [faq("Which one?", "The 4MP."), faq("", "", "কোনটি?", "৪ এমপি।")],
      seo_title_bn: "আইপি ক্যামেরা",
      og_image: "https://cdn.example.com/cat.jpg",
    });
    expect(value).toMatchObject({
      name_bn: "আইপি ক্যামেরা",
      note: "Free cable with kits",
      description: "Line one\nLine two",
      description_bn: "",
      bottom_text: { en: "Two paragraphs.\n\nSecond.", bn: "" },
      seo_title_bn: "আইপি ক্যামেরা",
    });
    expect((value.faqs as unknown[]).length).toBe(2);
  });

  it("menu icon and menu group (issue 1118)", () => {
    expect(
      ok("category_content", {
        icon: " network-switch ",
        menu_group: { en: " By  type ", bn: "ধরন অনুযায়ী" },
      }),
    ).toEqual({ icon: "network-switch", menu_group: { en: "By type", bn: "ধরন অনুযায়ী" } });
    expect(ok("category_content", { featured: true })).toEqual({ featured: true });
    expect(ok("category_content", { featured: false })).toEqual({ featured: false });
    expect(bad("category_content", { featured: "yes" })).toContain("featured");
    // Empty clears; either language of the group may be empty.
    expect(ok("category_content", { icon: "", menu_group: { en: "", bn: "" } })).toBeTruthy();
    for (const icon of ["Camera", "IconCamera", "camera icon", "-camera", "x".repeat(41)]) {
      expect(bad("category_content", { icon })).toContain("icon");
    }
    expect(bad("category_content", { menu_group: "By type" })).toContain("menu_group");
    expect(
      bad("category_content", {
        menu_group: { en: "x".repeat(CONTENT_LIMITS.menu_group + 1), bn: "" },
      }),
    ).toContain("menu_group");
    expect(bad("category_content", { menu_group: { en: "<b>By type</b>", bn: "" } })).toContain(
      "plain text",
    );
  });

  it("refuses a half-written bottom block: the shop shows it only with heading and text", () => {
    expect(bad("category_content", { bottom_heading: { en: "About", bn: "" } })).toContain(
      "together",
    );
    expect(
      bad("category_content", {
        bottom_heading: { en: "About", bn: "সম্পর্কে" },
        bottom_text: { en: "Text", bn: "" },
      }),
    ).toContain("bottom_text");
    // Both empty clears the block.
    expect(
      ok("category_content", {
        bottom_heading: { en: "", bn: "" },
        bottom_text: { en: "", bn: "" },
      }),
    ).toBeTruthy();
  });

  it("refuses a FAQ row without its answer, an empty row and more rows than the shop shows", () => {
    expect(bad("category_content", { faqs: [faq("Which one?", "")] })).toContain("faqs");
    expect(bad("category_content", { faqs: [faq("Q", "A", "প্রশ্ন", "")] })).toContain("faqs");
    expect(bad("category_content", { faqs: [faq("", "")] })).toContain("question");
    expect(
      bad("category_content", { faqs: Array(CONTENT_LIMITS.faqs + 1).fill(faq("Q", "A")) }),
    ).toContain("faqs");
    expect(ok("category_content", { faqs: [] })).toEqual({ faqs: [] });
  });

  it("refuses a long note, HTML, a bad image link and keys the shop does not read", () => {
    expect(bad("category_content", { note: "x".repeat(CONTENT_LIMITS.note + 1) })).toContain(
      "note",
    );
    expect(
      bad("category_content", {
        bottom_heading: { en: "About", bn: "" },
        bottom_text: { en: "<p>Text</p>", bn: "" },
      }),
    ).toContain("plain text");
    expect(bad("category_content", { og_image: "http://x.com/a.jpg" })).toContain("og_image");
    expect(bad("category_content", { h1: "IP Camera" })).toContain("h1");
    expect(bad("category_content", { bottom_heading: "About" })).toContain("bottom_heading");
  });
});

describe("brand content patch (issue 164)", () => {
  it("takes the intro, the block under the products, the FAQ and the SEO overrides", () => {
    const v = ok("brand_content", {
      description: { en: " Dahua makes cameras. ", bn: "দাহুয়া ক্যামেরা বানায়।" },
      bottom_heading: { en: "Why buy Dahua", bn: "" },
      bottom_text: { en: "Wide range.", bn: "" },
      faqs: [{ q: { en: "Warranty?", bn: "" }, a: { en: "See each product.", bn: "" } }],
      seo_title: "Dahua  price\nin Bangladesh",
      seo_description_bn: "দাহুয়ার দাম",
    });
    expect(v.description).toEqual({ en: "Dahua makes cameras.", bn: "দাহুয়া ক্যামেরা বানায়।" });
    expect(v.seo_title).toBe("Dahua price in Bangladesh");
  });

  it("refuses unknown keys, HTML, half a block and half a FAQ row", () => {
    expect(bad("brand_content", { name_bn: "x" })).toMatch(/name_bn/);
    bad("brand_content", { description: { en: "<b>x</b>", bn: "" } });
    bad("brand_content", { bottom_heading: { en: "Why", bn: "" } });
    bad("brand_content", {
      bottom_heading: { en: "Why", bn: "" },
      bottom_text: { en: "", bn: "" },
    });
    bad("brand_content", { faqs: [{ q: { en: "Q?", bn: "" }, a: { en: "", bn: "" } }] });
    bad("brand_content", { description: { en: "x".repeat(CONTENT_LIMITS.intro + 1), bn: "" } });
    bad("brand_content", {});
  });

  it("an empty value clears a key", () => {
    expect(ok("brand_content", { seo_title: "", faqs: [] })).toEqual({ seo_title: "", faqs: [] });
  });
});

describe("brand hub extras (issue 165)", () => {
  it("series link: a page of this shop, query allowed; no other site, #, or /bn", () => {
    expect(seriesLink("/cctv-camera?attr_series=wizsense")).toBe(
      "/cctv-camera?attr_series=wizsense",
    );
    expect(seriesLink(" /search?q=wizsense ")).toBe("/search?q=wizsense");
    expect(seriesLink("/bnc-connectors")).toBe("/bnc-connectors");
    for (const v of [
      "https://x.com/a",
      "//x.com/a",
      "/\\x.com",
      "javascript:alert(1)",
      "cctv-camera",
      "/a b",
      "/a#b",
      "/bn",
      "/bn/cctv-camera",
      "/bn?q=x",
      "",
    ]) {
      expect(seriesLink(v), v).toBeUndefined();
    }
  });

  it("takes the two ticks, the series chips and a pick of product handles", () => {
    const v = ok("brand_content", {
      official_partner: true,
      genuine: false,
      series: [
        { label: { en: " WizSense ", bn: "" }, href: "/cctv-camera?attr_series=wizsense" },
        { label: { en: "Lite", bn: "লাইট" }, href: "/search?q=dahua%20lite" },
      ],
      best_sellers: ["dahua-ipc-hfw1230s", "dahua-xvr1b04"],
    });
    expect(v.official_partner).toBe(true);
    expect(v.genuine).toBe(false);
    expect(v.series).toEqual([
      { label: { en: "WizSense", bn: "" }, href: "/cctv-camera?attr_series=wizsense" },
      { label: { en: "Lite", bn: "লাইট" }, href: "/search?q=dahua%20lite" },
    ]);
  });

  it("refuses a tick that is not true/false, a chip without an English label or a safe link, and too many", () => {
    bad("brand_content", { official_partner: "yes" });
    bad("brand_content", { genuine: 1 });
    bad("brand_content", { series: [{ label: { en: "", bn: "লাইট" }, href: "/search?q=lite" }] });
    bad("brand_content", { series: [{ label: { en: "<b>x</b>", bn: "" }, href: "/search?q=x" }] });
    expect(
      bad("brand_content", { series: [{ label: { en: "Lite", bn: "" }, href: "https://x.com" }] }),
    ).toContain("series");
    bad("brand_content", { series: [{ label: { en: "Lite", bn: "" } }] });
    bad("brand_content", {
      series: Array.from({ length: CONTENT_LIMITS.series + 1 }, (_, i) => ({
        label: { en: `S${i}`, bn: "" },
        href: "/search?q=s",
      })),
    });
    bad("brand_content", { best_sellers: ["a", "a"] });
    bad("brand_content", {
      best_sellers: Array.from({ length: CONTENT_LIMITS.best_sellers + 1 }, (_, i) => `p-${i}`),
    });
  });

  it("an empty list clears the chips and the pick", () => {
    expect(ok("brand_content", { series: [], best_sellers: [] })).toEqual({
      series: [],
      best_sellers: [],
    });
  });
});

describe("filter landing page text (issue 859)", () => {
  it("an intro in both languages, trimmed, as plain text", () => {
    expect(
      ok("filter_page", { intro: { en: " Dahua cameras.\nIn stock. ", bn: " ডাহুয়া। " } }),
    ).toEqual({ intro: { en: "Dahua cameras.\nIn stock.", bn: "ডাহুয়া।" } });
    expect(bad("filter_page", { intro: { en: "Dahua", bn: " " } })).toContain("write this text");
    expect(bad("filter_page", { intro: { en: "", bn: "ডাহুয়া" } })).toContain("write this text");
    expect(bad("filter_page", { intro: { en: "<p>Dahua</p>", bn: "ডাহুয়া" } })).toContain(
      "plain text",
    );
    expect(
      bad("filter_page", { intro: { en: "x".repeat(CONTENT_LIMITS.intro + 1), bn: "ডাহুয়া" } }),
    ).toContain("intro");
    expect(bad("filter_page", { intro: "Dahua" })).toContain("intro");
    expect(bad("filter_page", { intro: { en: "Dahua", bn: "ডাহুয়া" }, title: "Dahua" })).toContain(
      "title",
    );
    expect(bad("filter_page", { intro: { en: "৪টি", bn: "ডাহুয়া" } })).toContain("Latin digits");
  });

  it("title, H1 and description overrides, and the staff demand fields", () => {
    expect(ok("filter_page", {})).toEqual({});
    expect(
      ok("filter_page", {
        seo_title: { en: " 4MP cameras ", bn: "" },
        h1: null,
        target_query: " 4mp cctv ",
        search_volume: 1200,
        demand_notes: null,
      }),
    ).toEqual({
      seo_title: { en: "4MP cameras", bn: "" },
      h1: null,
      target_query: "4mp cctv",
      search_volume: 1200,
      demand_notes: null,
    });
    expect(bad("filter_page", { seo_title: { en: "ক্যামেরা ৪", bn: "" } })).toContain(
      "Latin digits",
    );
    expect(bad("filter_page", { search_volume: -1 })).toContain("search_volume");
    expect(bad("filter_page", { search_volume: 1.5 })).toContain("search_volume");
  });
});

describe("product details patch (issue 297)", () => {
  it("model, MPN, warranty months, features, key specs and the photo flag", () => {
    expect(
      ok("product_details", {
        model_number: "  DS-2CD1043G0-I ",
        mpn: "",
        warranty: 24,
        features: [" Night\nvision ", "IP67"],
        key_specs: { Resolution: " 4MP ", "Lens (mm)": "2.8" },
        needs_photo: false,
      }),
    ).toEqual({
      model_number: "DS-2CD1043G0-I",
      mpn: "",
      warranty: 24,
      features: ["Night vision", "IP67"],
      key_specs: { Resolution: "4MP", "Lens (mm)": "2.8" },
      needs_photo: false,
    });
    expect(ok("product_details", { warranty: "", key_specs: {}, features: [] })).toEqual({
      warranty: "",
      key_specs: {},
      features: [],
    });
  });

  it("the home page's Featured switch is a boolean, on or off (issue 1118)", () => {
    expect(ok("product_details", { featured: true })).toEqual({ featured: true });
    expect(ok("product_details", { featured: false })).toEqual({ featured: false });
  });

  it("refuses what the product page would not print", () => {
    for (const warranty of [0, -1, 1.5, CONTENT_LIMITS.warranty_months + 1, "12", "1 year"]) {
      expect(bad("product_details", { warranty })).toContain("warranty");
    }
    for (const key_specs of [
      { Resolution: "" },
      { Resolution: 4 },
      { "": "4MP" },
      { " Resolution": "4MP" },
      { "Lens: mm": "2.8" },
      { "<b>Lens</b>": "2.8" },
      { Lens: "<b>2.8</b>" },
      { ["x".repeat(CONTENT_LIMITS.spec_label + 1)]: "1" },
      Object.fromEntries(
        Array.from({ length: CONTENT_LIMITS.key_specs + 1 }, (_, i) => [`Spec ${i}`, "1"]),
      ),
      ["Resolution"],
    ]) {
      expect(bad("product_details", { key_specs })).toContain("key_specs");
    }
    expect(
      bad("product_details", { model_number: "x".repeat(CONTENT_LIMITS.model + 1) }),
    ).toContain("model_number");
    expect(bad("product_details", { features: ["<i>x</i>"] })).toContain("plain text");
    expect(bad("product_details", { needs_photo: "false" })).toContain("needs_photo");
    expect(bad("product_details", { featured: "true" })).toContain("featured");
    expect(bad("product_details", { featured: 1 })).toContain("featured");
    expect(bad("product_details", { is_featured: true })).toContain("is_featured");
    expect(bad("product_details", {})).toContain("at least one");
  });

  it("MPN follows the feeds' rule, as on the SEO card (issue 2386)", () => {
    expect(ok("product_details", { mpn: " DH-IPC-HFW1230S/0280B " })).toEqual({
      mpn: "DH-IPC-HFW1230S/0280B",
    });
    expect(ok("product_details", { mpn: "x".repeat(70) })).toEqual({ mpn: "x".repeat(70) });
    expect(bad("product_details", { mpn: "x".repeat(71) })).toContain("mpn");
    // Brackets are part of real part numbers (owner, 1 Jan 2027).
    for (const mpn of ["DS-2CD1023G2-LIU(F)", "CS-H8c (1080p)"]) {
      expect(ok("product_details", { mpn })).toEqual({ mpn });
      expect(ok("product_seo", { mpn })).toEqual({ mpn });
    }
    for (const mpn of ["-DH-IPC", ".5MP", "(F)", "DH-IPC#2", "IPC [2.8mm]", "ক্যামেরা"]) {
      expect(bad("product_seo", { mpn })).toContain("letter or digit first");
      expect(bad("product_details", { mpn })).toContain("letter or digit first");
    }
  });
});

// Issue 304: the product SEO widget's canonical, Merchant Center, GTIN and MPN fields.
describe("product SEO: canonical, Merchant Center, GTIN, MPN (issue 304)", () => {
  it("canonical: a path on this site only", () => {
    expect(canonicalPath("/dahua-ipc-hfw1230s")).toBe("/dahua-ipc-hfw1230s");
    expect(canonicalPath(" /cctv-camera/ip-camera ")).toBe("/cctv-camera/ip-camera");
    for (const v of [
      "https://other.example.com/x",
      "//evil.example/x",
      "/\\evil",
      "dahua",
      "/a?b=1",
      "/a#top",
      "/a b",
      "",
    ]) {
      expect([v, canonicalPath(v)]).toEqual([v, undefined]);
    }
    expect(ok("product_seo", { canonical_url: "/dahua-ipc" })).toEqual({
      canonical_url: "/dahua-ipc",
    });
    expect(ok("product_seo", { canonical_url: "" })).toEqual({ canonical_url: "" });
    expect(bad("product_seo", { canonical_url: "https://evil.example/x" })).toContain(
      "canonical_url",
    );
  });

  it("GTIN: 8, 12, 13 or 14 digits with a correct check digit", () => {
    // Real check digits: EAN-13, UPC-A, EAN-8, GTIN-14.
    for (const gtin of ["4006381333931", "036000291452", "96385074", "10012345678902"]) {
      expect(validGtin(gtin)).toBe(gtin);
    }
    expect(validGtin("4006-3813 33931")).toBe("4006381333931");
    for (const v of ["4006381333932", "12345", "40063813339311", "abc", "", null]) {
      expect(validGtin(v)).toBeNull();
    }
    expect(ok("product_seo", { gtin: "4006 3813 33931" })).toEqual({ gtin: "4006381333931" });
    expect(bad("product_seo", { gtin: "4006381333932" })).toContain("check digit");
    expect(ok("product_seo", { gtin: "" })).toEqual({ gtin: "" });
  });

  it("MPN: plain part numbers up to 70 characters", () => {
    expect(ok("product_seo", { mpn: "DH-IPC-HFW1230S-0280B" })).toEqual({
      mpn: "DH-IPC-HFW1230S-0280B",
    });
    expect(bad("product_seo", { mpn: "x".repeat(71) })).toContain("mpn");
    expect(bad("product_seo", { mpn: "<b>x</b>" })).toContain("mpn");
  });

  it("Merchant Center: a yes or no", () => {
    expect(ok("product_seo", { merchant_feed: false })).toEqual({ merchant_feed: false });
    expect(bad("product_seo", { merchant_feed: "no" })).toContain("merchant_feed");
  });
});
