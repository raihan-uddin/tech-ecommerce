import { describe, expect, it } from "vitest";
import {
  atAGlance,
  COMPARE_LIMIT,
  hasOurTake,
  helpContact,
  productContent,
  productDownloads,
  reviewedDate,
  specPdfUrl,
} from "../src/lib/catalog/product-content.ts";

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
      { url: "https://media.example.test/media-1.pdf", title: "Datasheet", bytes: 123456 },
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
