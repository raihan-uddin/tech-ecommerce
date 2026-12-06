import { describe, expect, it } from "vitest";
import { safeOgImage, specPdfUrl } from "../src/content-rules.ts";
import { CONTENT_LIMITS, validateContent } from "../src/content.ts";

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

describe("product SEO patch", () => {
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
    expect(bad("product_content", { warranty_text: "1 year" })).toContain("warranty_text");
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
