import { missingBangla } from "../home-banners";

const FIELDS = [
  ["eyebrow", { en: "Small heading", bn: "ছোট শিরোনাম" }, false],
  ["title", { en: "Title", bn: "শিরোনাম" }, true],
  ["cta", { en: "Button", bn: "বাটন" }, true],
] as const;

describe("home banners: texts with no Bangla (issue 329)", () => {
  it("names each text written in English only", () => {
    const item = { category: "cctv", title: { en: "Cameras" }, cta: { en: "Shop", bn: "  " } };
    expect(missingBangla(item, FIELDS)).toEqual([FIELDS[1][1], FIELDS[2][1]]);
  });

  it("is quiet when Bangla is written, and for a text left empty in both languages", () => {
    const item = {
      category: "cctv",
      eyebrow: { en: "" },
      title: { en: "Cameras", bn: "ক্যামেরা" },
      cta: { en: "Shop", bn: "কিনুন" },
    };
    expect(missingBangla(item, FIELDS)).toEqual([]);
    expect(missingBangla({ category: "" }, FIELDS)).toEqual([]);
  });
});
