import { describe, expect, it } from "vitest";
import {
  atAGlance,
  COMPARE_LIMIT,
  hasOurTake,
  productContent,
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
        compareHandles: [],
        specPdf: null,
        boughtWithHandles: [],
        videoId: null,
      });
    }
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
