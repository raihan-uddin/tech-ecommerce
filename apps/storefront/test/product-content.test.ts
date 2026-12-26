import { describe, expect, it } from "vitest";
import {
  atAGlance,
  COMPARE_LIMIT,
  hasOurTake,
  helpContact,
  productContent,
  productDownloads,
  reviewedDate,
  showsEnglishText,
  specPdfUrl,
  withPageText,
} from "../src/lib/catalog/product-content.ts";
import { productJsonLd, toProductDetail, type SpecRow } from "../src/lib/catalog/product-detail.ts";

// Product page content cards (issue 904): a card or field shows only with data behind it.

const empty = productContent(null);

describe("productContent", () => {
  it("is empty for a product with no notes", () => {
    for (const meta of [null, undefined, {}, { warranty: 12, features: ["PoE"] }]) {
      expect(productContent(meta)).toEqual({
        pros: [],
        cons: [],
        bestFor: [],
        inBox: [],
        summaryBn: null,
        takeNote: null,
        takeNoteLang: "en",
        reviewedBy: null,
        reviewedAt: null,
        compareHandles: [],
        specPdf: null,
        boughtWithHandles: [],
        video: null,
        view360: [],
        downloads: [],
        warrantyText: null,
        warrantyTextLang: "en",
        titleBn: null,
        descriptionBn: null,
      });
    }
  });

  it("keeps the Bangla summary for the Bangla page only", () => {
    const meta = { summary_bn: "রাতেও রঙিন ছবি।" };
    expect(productContent(meta, "bn").summaryBn).toBe("রাতেও রঙিন ছবি।");
    expect(productContent(meta, "en").summaryBn).toBeNull();
    // A summary alone gives the English page no Our take card.
    expect(hasOurTake(productContent(meta, "en"), 0)).toBe(false);
  });

  it("reads the written fields and drops blanks and wrong types", () => {
    const c = productContent({
      pros: ["Colour at night", " ", 3, " Built-in mic "],
      cons: "not a list",
      best_for: ["Shops"],
      in_box: [],
      summary_bn: "  রাতেও রঙিন ছবি।  ",
      compare_with: ["a", "a", "b", "c", "d"],
      spec_pdf: "https://files.shop.test/sheet.pdf",
    });
    expect(c.pros).toEqual(["Colour at night", "Built-in mic"]);
    expect(c.cons).toEqual([]);
    expect(c.bestFor).toEqual(["Shops"]);
    expect(c.inBox).toEqual([]);
    expect(c.summaryBn).toBe("রাতেও রঙিন ছবি।");
    // No repeats, and never more than the card draws.
    expect(c.compareHandles).toEqual(["a", "b", "c"]);
    expect(c.compareHandles).toHaveLength(COMPARE_LIMIT);
    expect(c.specPdf).toBe("https://files.shop.test/sheet.pdf");
  });
});

describe("specPdfUrl", () => {
  it("accepts only an https link to a .pdf file", () => {
    expect(specPdfUrl("https://files.shop.test/a/Sheet.PDF?v=2")).toBe(
      "https://files.shop.test/a/Sheet.PDF?v=2",
    );
    for (const bad of [
      null,
      "",
      12,
      "sheet.pdf",
      "http://files.shop.test/sheet.pdf",
      "https://files.shop.test/product-page",
      "https://files.shop.test/page?file=sheet.pdf",
      "javascript:alert(1)//.pdf",
    ]) {
      expect(specPdfUrl(bad)).toBeNull();
    }
  });
});

describe("hasOurTake", () => {
  it("is false with no notes and no product to compare with", () => {
    expect(hasOurTake(empty, 0)).toBe(false);
    // Handles that matched no published product do not make a card.
    expect(hasOurTake(productContent({ compare_with: ["gone"] }), 0)).toBe(false);
    // Nor does the spec sheet: its link lives in the spec table.
    expect(hasOurTake(productContent({ spec_pdf: "https://files.shop.test/s.pdf" }), 0)).toBe(
      false,
    );
  });

  it("is true with any one note, or a product to compare with", () => {
    for (const meta of [
      { pros: ["a"] },
      { cons: ["a"] },
      { best_for: ["a"] },
      { in_box: ["a"] },
      { summary_bn: "ক" },
    ]) {
      expect(hasOurTake(productContent(meta), 0)).toBe(true);
    }
    expect(hasOurTake(empty, 1)).toBe(true);
  });
});

describe("atAGlance", () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({ label: `L${i}`, value: `V${i}` }));

  it("is null without specs or features", () => {
    expect(atAGlance({ specs: [], features: [] })).toBeNull();
  });

  it("shows the first four specs, and features only when there are no specs", () => {
    expect(atAGlance({ specs: rows, features: ["f"] })).toEqual({ specs: rows.slice(0, 4) });
    expect(atAGlance({ specs: [], features: ["a", "b", "c", "d"] })).toEqual({
      features: ["a", "b", "c"],
    });
  });
});

describe("helpContact", () => {
  it("is null when the shop has no WhatsApp number and no hotline", () => {
    for (const business of [null, undefined, {}, { hotline: " ", whatsapp: "" }]) {
      expect(helpContact(business, "Hello")).toBeNull();
    }
    // A number WhatsApp cannot use is no chat, and makes no card on its own.
    expect(helpContact({ whatsapp: "12" }, "Hello")).toBeNull();
  });

  it("chats on WhatsApp with the message, and keeps the hotline to name in the text", () => {
    expect(helpContact({ hotline: "01700-000000", whatsapp: "01700-000001" }, "Hi: A & B")).toEqual(
      { chat: "https://wa.me/8801700000001?text=Hi%3A%20A%20%26%20B", hotline: "01700-000000" },
    );
    expect(helpContact({ whatsapp: "01700-000001" }, "Hi")).toEqual({
      chat: "https://wa.me/8801700000001?text=Hi",
      hotline: null,
    });
  });

  it("falls back to the hotline without a usable WhatsApp number", () => {
    expect(helpContact({ hotline: "01700-000000", whatsapp: "12" }, "Hi")).toEqual({
      chat: null,
      hotline: "01700-000000",
    });
  });
});

describe("productDownloads (issue 808)", () => {
  const doc = (over: Record<string, unknown> = {}) => ({
    media_id: "med_1",
    url: "https://media.example.test/media-1.pdf",
    title: { en: "Datasheet", bn: "ডেটাশিট" },
    size_bytes: 123456,
    ...over,
  });

  it("lists each well-formed PDF with its title in the page's language and its size", () => {
    expect(productDownloads([doc()], "en")).toEqual([
      {
        url: "https://media.example.test/media-1.pdf",
        title: "Datasheet",
        titleLang: "en",
        bytes: 123456,
      },
    ]);
    expect(productDownloads([doc()], "bn")[0]!.title).toBe("ডেটাশিট");
    // No Bangla title: the Bangla page falls back to English; the English page never shows Bangla.
    expect(productDownloads([doc({ title: { en: "Manual" } })], "bn")[0]!.title).toBe("Manual");
    expect(
      productDownloads([doc({ title: { en: "Manual", bn: "ম্যানুয়াল" } })], undefined)[0]!.title,
    ).toBe("Manual");
    expect(productContent({ documents: [doc()] }, "bn").downloads).toHaveLength(1);
  });

  it("skips entries that are not an https PDF with a title, and a bad size", () => {
    const list = [
      doc({ url: "http://media.example.test/a.pdf" }),
      doc({ url: "https://media.example.test/a.html" }),
      doc({ url: "javascript:alert(1)" }),
      doc({ url: 5 }),
      doc({ title: { en: "  " } }),
      doc({ title: "Manual" }),
      null,
      "x",
      doc({ url: "https://media.example.test/ok.pdf", size_bytes: -5 }),
      doc({ url: "https://media.example.test/ok2.pdf", size_bytes: "big" }),
    ];
    const out = productDownloads(list, "en");
    expect(out.map((d) => d.url)).toEqual([
      "https://media.example.test/ok.pdf",
      "https://media.example.test/ok2.pdf",
    ]);
    expect(out.every((d) => d.bytes === null)).toBe(true);
    for (const none of [null, undefined, "x", {}, 5]) expect(productDownloads(none)).toEqual([]);
  });

  it("shows at most ten, in the staff's order", () => {
    const many = Array.from({ length: 14 }, (_, i) =>
      doc({ url: `https://media.example.test/d${i}.pdf`, title: { en: `Doc ${i}` } }),
    );
    const out = productDownloads(many, "en");
    expect(out).toHaveLength(10);
    expect(out.map((d) => d.title).slice(0, 3)).toEqual(["Doc 0", "Doc 1", "Doc 2"]);
  });
});

describe("shop note and reviewed by (issue 1501)", () => {
  const meta = {
    take_note: "Tested in our showroom.",
    take_note_bn: "আমাদের শোরুমে পরীক্ষা করা।",
    reviewed_by: " Sales team ",
    reviewed_at: "2026-12-20",
  };

  it("reads the English note on the English page and never the Bangla one", () => {
    const c = productContent({ take_note_bn: meta.take_note_bn }, "en");
    expect(c.takeNote).toBeNull();
    const en = productContent(meta, "en");
    expect(en).toMatchObject({
      takeNote: "Tested in our showroom.",
      takeNoteLang: "en",
      reviewedBy: "Sales team",
      reviewedAt: "2026-12-20",
    });
  });

  it("never shows an email or a user id saved as the reviewer (issue 1736)", () => {
    for (const reviewed_by of ["staff@example.test", "user_01JABCDEFGHJKMNPQRSTVWXYZ0"])
      expect(productContent({ ...meta, reviewed_by }, "en").reviewedBy).toBeNull();
  });

  it("reads the Bangla note on /bn", () => {
    expect(productContent(meta, "bn")).toMatchObject({
      takeNote: "আমাদের শোরুমে পরীক্ষা করা।",
      takeNoteLang: "bn",
    });
  });

  it("falls back to the English note on /bn and marks it as English", () => {
    const c = productContent({ take_note: meta.take_note, take_note_bn: "  " }, "bn");
    expect(c.takeNote).toBe("Tested in our showroom.");
    expect(c.takeNoteLang).toBe("en");
  });

  it("ignores a date that is not a real date", () => {
    expect(productContent({ reviewed_at: "2026-02-31" }).reviewedAt).toBeNull();
    expect(productContent({ reviewed_at: "2026-13-01" }).reviewedAt).toBeNull();
    expect(productContent({ reviewed_at: "yesterday" }).reviewedAt).toBeNull();
  });

  it("a note makes the card; the reviewer alone does not", () => {
    expect(hasOurTake(productContent({ take_note: "Good." }, "en"), 0)).toBe(true);
    expect(hasOurTake(productContent({ reviewed_by: "Sales team" }, "en"), 0)).toBe(false);
    expect(hasOurTake(productContent({ take_note_bn: "ভালো।" }, "en"), 0)).toBe(false);
  });

  it("writes the date in the page language with Latin digits", () => {
    expect(reviewedDate("2026-12-20", "en")).toBe("20 Dec 2026");
    expect(reviewedDate("2026-12-20", "bn")).toMatch(/^20 .+ 2026$/);
  });
});

describe("Bangla name and description, warranty terms (issue 303)", () => {
  const record = (metadata: Record<string, unknown>) => ({
    id: "prod_1",
    handle: "cam",
    title: "Uniview IPC3612LB 2MP Camera",
    thumbnail: "https://media.shop.test/a.webp",
    images: [{ url: "https://media.shop.test/a.webp" }],
    description: "A camera.",
    categories: [{ id: "pcat_ip" }],
    metadata,
    variants: [
      {
        id: "v1",
        sku: "TME-1",
        calculated_price: { calculated_amount: 2850, original_amount: 2850 },
        price_info: { call_for_price: false },
      },
    ],
  });
  const bangla = {
    title_bn: " ইউনিভিউ ২ মেগাপিক্সেল ক্যামেরা ",
    description_bn: "রাতে পরিষ্কার ছবি।",
  };
  const page = (metadata: Record<string, unknown>, locale: "en" | "bn") =>
    withPageText(toProductDetail(record(metadata), locale));

  it("/bn shows the Bangla name and description when staff wrote them", () => {
    expect(page(bangla, "bn")).toMatchObject({
      title: "ইউনিভিউ ২ মেগাপিক্সেল ক্যামেরা",
      titleLang: "bn",
      titleEn: "Uniview IPC3612LB 2MP Camera",
      description: "রাতে পরিষ্কার ছবি।",
      descriptionLang: "bn",
    });
  });

  it("the English page never shows them: products are English unless /bn has its own text", () => {
    expect(page(bangla, "en")).toMatchObject({
      title: "Uniview IPC3612LB 2MP Camera",
      titleLang: "en",
      description: "A camera.",
      descriptionLang: "en",
    });
    expect(productContent(bangla, "en")).toMatchObject({ titleBn: null, descriptionBn: null });
  });

  it("each falls back to English on its own; blank or wrong types count as not written", () => {
    expect(page({ title_bn: bangla.title_bn }, "bn")).toMatchObject({
      titleLang: "bn",
      description: "A camera.",
      descriptionLang: "en",
    });
    expect(page({ description_bn: bangla.description_bn }, "bn")).toMatchObject({
      title: "Uniview IPC3612LB 2MP Camera",
      titleLang: "en",
      descriptionLang: "bn",
    });
    for (const metadata of [{}, { title_bn: "  ", description_bn: "" }, { title_bn: 5 }]) {
      expect(page(metadata, "bn")).toMatchObject({
        title: "Uniview IPC3612LB 2MP Camera",
        titleLang: "en",
        description: "A camera.",
        descriptionLang: "en",
      });
    }
  });

  it("the 'some details are in English' notice stays while any product text is English", () => {
    // Name and description in Bangla and nothing else written: all Bangla, no notice.
    const translated = page(bangla, "bn");
    expect(translated).toMatchObject({ specs: [], features: [] });
    expect(showsEnglishText(translated)).toBe(false);
    // The name or the description still English.
    expect(showsEnglishText(page({ title_bn: bangla.title_bn }, "bn"))).toBe(true);
    expect(showsEnglishText(page({ description_bn: bangla.description_bn }, "bn"))).toBe(true);
    expect(showsEnglishText(page({}, "bn"))).toBe(true);
    // Translated, but a list that has no Bangla version is written.
    const english: Record<string, unknown>[] = [
      { features: ["Night vision"] },
      { key_specs: { Lens: "2.8 mm" } },
      { pros: ["Sharp at night"] },
      { cons: ["No audio"] },
      { in_box: ["Camera"] },
      { best_for: ["Shops"] },
      // Shown in English because the Bangla text is not written.
      { take_note: "We like it." },
      { warranty_text: "2 years." },
    ];
    for (const metadata of english) {
      expect([metadata, showsEnglishText(page({ ...bangla, ...metadata }, "bn"))]).toEqual([
        metadata,
        true,
      ]);
    }
    // The same two in Bangla are not English text.
    const notes = {
      take_note: "We like it.",
      take_note_bn: "আমাদের পছন্দ।",
      warranty_text: "2 years.",
      warranty_text_bn: "২ বছর।",
    };
    expect(showsEnglishText(page({ ...bangla, ...notes }, "bn"))).toBe(false);
    // Typed specifications count like the key specs.
    expect(
      showsEnglishText({ ...translated, specs: [{ label: "Lens", value: "2.8 mm" }] as never }),
    ).toBe(true);
  });

  it("no notice for what is not English text: no description, a bare number, yes/no (issue 1739)", () => {
    // Nobody wrote a description: the page says so in Bangla.
    const none = withPageText(
      toProductDetail({ ...record({ title_bn: bangla.title_bn }), description: null }, "bn"),
    );
    expect(none).toMatchObject({ description: null, descriptionLang: "en" });
    expect(showsEnglishText(none)).toBe(false);

    const translated = page(bangla, "bn");
    const group = (label: string) => ({ key: "g", label, rank: 0 });
    const rows: [SpecRow, boolean][] = [
      [{ label: "চ্যানেল", value: "8" }, false],
      [{ label: "রাতে দেখা", value: null, bool: true }, false],
      [{ label: "পাওয়ার", value: "১২ ভোল্ট", group: group("বিদ্যুৎ") }, false],
      [{ label: "Channels", value: "8" }, true],
      [{ label: "Night vision", value: null, bool: false }, true],
      [{ label: "লেন্স", value: "2.8 mm" }, true],
      [{ label: "চ্যানেল", value: "8", group: group("Recording") }, true],
    ];
    for (const [row, english] of rows) {
      expect([row, showsEnglishText({ ...translated, specs: [row] })]).toEqual([row, english]);
    }
  });

  it("a PDF title that exists only in English keeps the notice (issue 1739)", () => {
    const pdf = (title: object) => ({
      ...bangla,
      documents: [{ url: "https://media.shop.test/a.pdf", title }],
    });
    expect(showsEnglishText(page(pdf({ en: "Manual" }), "bn"))).toBe(true);
    expect(showsEnglishText(page(pdf({ en: "Manual", bn: "ম্যানুয়াল" }), "bn"))).toBe(false);
  });

  it("structured data carries the page's own language: Bangla name and description on /bn", () => {
    const opts = {
      url: "https://shop.test/bn/cam",
      imageBase: "https://shop.test",
      seller: "Shop",
    };
    expect(productJsonLd(page(bangla, "bn"), opts)).toMatchObject({
      name: "ইউনিভিউ ২ মেগাপিক্সেল ক্যামেরা",
      description: "রাতে পরিষ্কার ছবি।",
    });
    expect(productJsonLd(page(bangla, "en"), opts)).toMatchObject({
      name: "Uniview IPC3612LB 2MP Camera",
      description: "A camera.",
    });
  });

  it("stored HTML stays text: nothing is turned into markup, and JSON-LD cannot close its script", () => {
    const html = '<script>alert(1)</script><img src=x onerror="alert(1)">';
    const p = page({ title_bn: html, description_bn: html, warranty_text: html }, "bn");
    // The reader hands the page the string as it is; the page prints it as a text node.
    expect([p.title, p.description, p.content.warrantyText]).toEqual([html, html, html]);
    const opts = {
      url: "https://shop.test/bn/cam",
      imageBase: "https://shop.test",
      seller: "Shop",
    };
    // What the page writes into <script type="application/ld+json"> (ProductPage `jsonLd`).
    const inline = JSON.stringify(productJsonLd(p, opts)).replace(/</g, "\\u003c");
    expect(inline).not.toContain("<");
    expect(JSON.parse(inline)).toMatchObject({ name: html, description: html });
  });

  it("warranty terms: English on the English page, Bangla on /bn with the English fallback", () => {
    const terms = {
      warranty_text: " 2 years brand warranty. ",
      warranty_text_bn: "২ বছরের ওয়ারেন্টি।",
    };
    expect(productContent(terms, "en")).toMatchObject({
      warrantyText: "2 years brand warranty.",
      warrantyTextLang: "en",
    });
    expect(productContent(terms, "bn")).toMatchObject({
      warrantyText: "২ বছরের ওয়ারেন্টি।",
      warrantyTextLang: "bn",
    });
    expect(productContent({ warranty_text: terms.warranty_text }, "bn")).toMatchObject({
      warrantyText: "2 years brand warranty.",
      warrantyTextLang: "en",
    });
    // Bangla terms alone give the English page nothing.
    expect(
      productContent({ warranty_text_bn: terms.warranty_text_bn }, "en").warrantyText,
    ).toBeNull();
    // The terms alone do not make an Our take card: they have their own tab.
    expect(hasOurTake(productContent(terms, "en"), 0)).toBe(false);
  });
});
