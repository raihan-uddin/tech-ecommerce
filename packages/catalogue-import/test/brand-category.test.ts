import { describe, expect, it } from "vitest";
import { canonicalBrand, detectBrand } from "../src/brand.ts";
import {
  CategoryConfigError,
  loadCategoryConfig,
  resolveCategory,
  unmappedErpCategories,
} from "../src/category.ts";
import { parseCsv } from "../src/csv.ts";
import { brands, categories } from "./fixtures.ts";

describe("detectBrand", () => {
  it("finds an alias as a whole word, earliest first", () => {
    expect(detectBrand(brands, "UNV IPC3612LB HIKVISION BRACKET")?.name).toBe("Uniview");
    expect(detectBrand(brands, "6 TB HARD DISK WD")?.name).toBe("Western Digital");
    expect(detectBrand(brands, "CONNECTOR TP LINK 1000 PCS")?.name).toBe("TP-Link");
  });
  it("does not match inside other words", () => {
    expect(detectBrand(brands, "WDX SWITCH")).toBeNull();
  });
  it("uses curated model prefixes when the name has no brand", () => {
    expect(detectBrand(brands, "DS-2CE16D0T-EXLPF", "DS-2CE16D0T-EXLPF")).toMatchObject({
      name: "Hikvision",
      via: "model_pattern",
    });
  });
  it("returns null for unknown brands instead of guessing", () => {
    expect(detectBrand(brands, 'CAMERA STAND 10"')).toBeNull();
  });
  it("canonicalises researched brand spellings", () => {
    expect(canonicalBrand(brands, "WD")?.name).toBe("Western Digital");
    expect(canonicalBrand(brands, "Uniview (Uniarch)")?.name).toBe("Uniview");
  });
});

describe("resolveCategory", () => {
  it("uses research when it is trusted", () => {
    const r = resolveCategory(categories, {
      erpCategory: "CCTV",
      text: "DS-2CE16D0T",
      researchCategory: "IP Camera",
      researchTrusted: true,
    });
    expect(r).toMatchObject({
      handle: "ip-camera",
      path: "cctv-camera/ip-camera",
      source: "research",
    });
  });
  it("ignores untrusted research and refines a mixed ERP category with rules", () => {
    const r = resolveCategory(categories, {
      erpCategory: "cctv ",
      text: "HIKVISION DS-2CE16D0T",
      researchCategory: "IP Camera",
      researchTrusted: false,
    });
    expect(r).toMatchObject({ handle: "hd-analog-camera", source: "rule", is_leaf: true });
  });
  it("keeps the ERP default (non-leaf) when no rule matches", () => {
    const r = resolveCategory(categories, {
      erpCategory: "CCTV",
      text: "BULB",
      researchTrusted: false,
    });
    expect(r).toMatchObject({ handle: "cctv-camera", source: "erp_map", is_leaf: false });
  });
  it("does not apply rules to precise ERP categories", () => {
    const r = resolveCategory(categories, {
      erpCategory: "CCTV ACCESSORIES",
      text: "NVR BRACKET",
      researchTrusted: false,
    });
    expect(r.handle).toBe("cctv-accessories");
  });
  it("fails on an unmapped ERP category", () => {
    expect(unmappedErpCategories(categories, ["CCTV", "toner ", "NVR"])).toEqual(["TONER"]);
    expect(() =>
      resolveCategory(categories, { erpCategory: "TONER", text: "", researchTrusted: false }),
    ).toThrow(CategoryConfigError);
  });
  it("rejects a category handle that is not one part of a page address", () => {
    const tree = parseCsv("handle,parent,name_en,research_category\nnvr/dvr,,A,\n");
    expect(() => loadCategoryConfig(tree, [], [])).toThrow(/use only letters, digits and dashes/);
  });
  it("rejects config pointing at unknown handles", () => {
    expect(() =>
      loadCategoryConfig(
        parseCsv("handle,parent,name_en,research_category\na,,A,\n"),
        parseCsv("erp_category,category_handle,refine\nX,b,no\n"),
        [],
      ),
    ).toThrow(/unknown category handle "b"/);
  });
});

describe("parseCsv", () => {
  it("handles quoted fields with commas and escaped quotes", () => {
    expect(parseCsv('a,b\n"x, y","say ""hi"""\r\n')).toEqual([{ a: "x, y", b: 'say "hi"' }]);
  });
});
