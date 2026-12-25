import { CONTENT_LIMITS, validateContent } from "@technova/clients/content";
import { describe, expect, it } from "vitest";
import {
  buildCategoryTree,
  categoryIntro,
  categoryName,
  categoryNote,
  tabCategories,
} from "../src/lib/catalog/categories.ts";
import { categoryBottom, categoryFaqs } from "../src/lib/catalog/category-bottom.ts";
import { buildMegaMenus, type MegaMenuLabels } from "../src/lib/catalog/mega-menu.ts";
import { priceListAnswer } from "../src/lib/catalog/price-list.ts";
import { productContent } from "../src/lib/catalog/product-content.ts";
import { site } from "../src/lib/site.ts";
import { toProductDetail } from "../src/lib/catalog/product-detail.ts";
import { featured, featuredSubtitle, toCardProduct } from "../src/lib/catalog/products.ts";
import { seoOverrides } from "../src/lib/seo-metadata.ts";

// One source of truth (issues 309, 304, 303): what the admin routes save is what these readers show.
// The routes store the validated patch as it is: `description` on the category, the rest in
// `metadata`; an empty value removes the key.

function saved(
  kind: "category_content" | "product_seo" | "product_content" | "product_details",
  body: unknown,
) {
  const result = validateContent(kind, body);
  if (!result.ok) throw new Error(result.error);
  const { description, ...metadata } = result.value;
  for (const [key, value] of Object.entries(metadata)) {
    if (value === "" || (!!value && typeof value === "object" && !Object.keys(value).length)) {
      delete metadata[key];
    }
  }
  return { description: typeof description === "string" ? description : null, metadata };
}

describe("category page text saved in admin", () => {
  const record = {
    id: "pcat_1",
    name: "IP Camera",
    handle: "ip-camera",
    parent_category_id: null,
    ...saved("category_content", {
      name_bn: "আইপি ক্যামেরা",
      note: " Free cable\nwith every kit ",
      note_bn: "",
      description: "Cameras that record over the network.",
      description_bn: "নেটওয়ার্ক ক্যামেরা।",
      price_list_answer: "IP cameras cost ৳2,500 to ৳9,000.\nMost buy the 4MP.",
      price_list_answer_bn: "",
      bottom_heading: { en: "About IP cameras", bn: "" },
      bottom_text: { en: "Pick by resolution.", bn: "" },
      faqs: [
        { q: { en: "Which one?", bn: "কোনটি?" }, a: { en: "The 4MP.", bn: "৪ এমপি।" } },
        { q: { en: "PoE?", bn: "" }, a: { en: "Yes.", bn: "" } },
      ],
      seo_title: "IP Camera Price in Bangladesh",
      seo_description_bn: "আইপি ক্যামেরার দাম",
      og_image: "https://cdn.example.com/ip-camera.jpg",
    }),
  };

  it("note and intro show per language, never the other language's text", () => {
    expect(categoryName(record, "bn")).toBe("আইপি ক্যামেরা");
    expect(categoryName(record, "en")).toBe("IP Camera");
    expect(categoryNote(record, "en")).toBe("Free cable with every kit");
    expect(categoryNote(record, "bn")).toBe("");
    expect(categoryIntro(record, "en")).toBe("Cameras that record over the network.");
    expect(categoryIntro(record, "bn")).toBe("নেটওয়ার্ক ক্যামেরা।");
  });

  it("the price list answer shows per language, as plain text (issue 1082)", () => {
    expect(priceListAnswer(record.metadata, "en")).toBe(
      "IP cameras cost ৳2,500 to ৳9,000. Most buy the 4MP.",
    );
    // Not written in Bangla: the page writes its own answer, never the English one.
    expect(priceListAnswer(record.metadata, "bn")).toBe("");
  });

  it("the block under the products and the questions show where they were written", () => {
    expect(categoryBottom(record.metadata, "en")).toEqual({
      heading: "About IP cameras",
      body: "Pick by resolution.",
    });
    expect(categoryBottom(record.metadata, "bn")).toBeNull();
    expect(categoryFaqs(record.metadata, "en")).toHaveLength(2);
    expect(categoryFaqs(record.metadata, "bn")).toEqual([
      { question: "কোনটি?", answer: "৪ এমপি।" },
    ]);
  });

  it("the menu icon and the menu group show in the menus (issue 1118)", () => {
    const top = { id: "pcat_0", name: "CCTV", handle: "cctv", parent_category_id: null };
    const child = (id: string, rank: number, body: unknown) => ({
      id,
      name: id,
      handle: id,
      parent_category_id: top.id,
      rank,
      ...saved("category_content", body),
    });
    const all = [
      { ...top, ...saved("category_content", { icon: "camera" }) },
      child("ip", 0, { menu_group: { en: "x".repeat(60), bn: "ধরন অনুযায়ী" } }),
      child("dome", 1, { menu_group: { en: "By shape", bn: "" } }),
      // Cleared: listed under the menu's own "Categories" heading.
      child("kit", 2, { icon: "", menu_group: { en: "", bn: "" } }),
    ];
    expect(buildCategoryTree(all, "en")[0]).toMatchObject({ icon: "camera", featured: false });
    // The home page's tiles: the categories switched on in admin, and not one switched off.
    const flagged = buildCategoryTree(
      [...all, child("nvr", 3, { featured: true }), child("dvr", 4, { featured: false })],
      "en",
    );
    expect(tabCategories(flagged, new Map()).map((c) => c.handle)).toEqual(["nvr"]);
    expect(buildCategoryTree(all, "en")[0]!.children[2]!.icon).toBeUndefined();
    const headings = (locale: "en" | "bn") =>
      buildMegaMenus({
        categories: all,
        tree: buildCategoryTree(all, locale),
        products: [],
        brands: [],
        filterPages: [],
        menuPromos: [],
        helpLinks: [],
        locale,
        labels: { categories: "Categories", summarySubs: () => "" } as unknown as MegaMenuLabels,
      })[top.id]!.columns.map((c) => c.heading);
    expect(headings("en")).toEqual(["x".repeat(60), "By shape", "Categories"]);
    // A group written only in English stands in on the Bangla site.
    expect(headings("bn")).toEqual(["ধরন অনুযায়ী", "By shape", "Categories"]);
  });

  it("search overrides apply per language, with the sharing image", () => {
    expect(seoOverrides(record.metadata, "en", { localizeText: true })).toEqual({
      title: "IP Camera Price in Bangladesh",
      ogImage: "https://cdn.example.com/ip-camera.jpg",
    });
    expect(seoOverrides(record.metadata, "bn", { localizeText: true })).toEqual({
      description: "আইপি ক্যামেরার দাম",
      ogImage: "https://cdn.example.com/ip-camera.jpg",
    });
  });
});

describe("product search overrides saved in admin", () => {
  it("the longest text the admin accepts is still shown, not ignored", () => {
    const { metadata } = saved("product_seo", {
      seo_title: "t".repeat(120),
      seo_description: "d".repeat(320),
      seo_title_bn: "বুলেট ক্যামেরা",
      og_image: "/media/bullet.jpg",
    });
    expect(seoOverrides(metadata, "en")).toEqual({
      title: "t".repeat(120),
      description: "d".repeat(320),
      ogImage: "/media/bullet.jpg",
    });
    expect(seoOverrides(metadata, "bn").title).toBe("বুলেট ক্যামেরা");
  });
});

describe("product notes saved in admin", () => {
  const frames = Array.from(
    { length: 8 },
    (_, i) => `https://media.${site.domains[0]}/360/frame-${i + 1}.webp`,
  );

  it("every saved value is shown: nothing is dropped or cut by the reader", () => {
    const { metadata } = saved("product_content", {
      pros: Array.from({ length: 10 }, (_, i) => ` Pro ${i} `),
      cons: ["No microphone"],
      best_for: ["Shops"],
      in_box: ["Camera", "Screws"],
      summary_bn: " রাতে পরিষ্কার ছবি দেয়। ",
      take_note: " Tested in our showroom. ",
      reviewed_by: "  Sales   team ",
      reviewed_at: "2026-12-20",
      compare_with: ["cam-a", "cam-b", "cam-c"],
      spec_pdf: "https://cdn.example.com/bullet-4mp.pdf",
      bought_with: ["nvr-a", "cable-b", "hdd-c"],
      video_url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      // Issue 733: photos on this shop's media host (`media.<domain>`).
      view_360: frames,
    });
    expect(productContent(metadata)).toEqual({
      pros: Array.from({ length: 10 }, (_, i) => `Pro ${i}`),
      cons: ["No microphone"],
      bestFor: ["Shops"],
      inBox: ["Camera", "Screws"],
      summaryBn: "রাতে পরিষ্কার ছবি দেয়।",
      takeNote: "Tested in our showroom.",
      takeNoteLang: "en",
      reviewedBy: "Sales team",
      reviewedAt: "2026-12-20",
      compareHandles: ["cam-a", "cam-b", "cam-c"],
      specPdf: "https://cdn.example.com/bullet-4mp.pdf",
      boughtWithHandles: ["nvr-a", "cable-b", "hdd-c"],
      video: { kind: "youtube", id: "dQw4w9WgXcQ" },
      view360: frames,
      downloads: [],
      warrantyText: null,
      warrantyTextLang: "en",
      titleBn: null,
      descriptionBn: null,
    });
  });

  it("the longest Bangla name, description and warranty terms the admin accepts are shown on /bn (issue 303)", () => {
    const L = CONTENT_LIMITS;
    const { metadata } = saved("product_content", {
      title_bn: ` ${"কি".repeat(L.product_title)} `,
      description_bn: `${"কি".repeat(L.product_description - 2)}\n।`,
      warranty_text: "x".repeat(L.warranty_text),
      warranty_text_bn: "কি".repeat(L.warranty_text),
      content_status: "unique",
    });
    expect(productContent(metadata, "bn")).toMatchObject({
      titleBn: "কি".repeat(L.product_title),
      descriptionBn: `${"কি".repeat(L.product_description - 2)}\n।`,
      warrantyText: "কি".repeat(L.warranty_text),
      warrantyTextLang: "bn",
    });
    expect(productContent(metadata, "en")).toMatchObject({
      titleBn: null,
      descriptionBn: null,
      warrantyText: "x".repeat(L.warranty_text),
    });
  });

  it("an uploaded video and 360° photos on the shop's media host are shown (issue 733)", () => {
    const mp4 = `https://media.${site.domains[0]}/v/demo.mp4`;
    const { metadata } = saved("product_content", { video_url: mp4, view_360: frames });
    expect(productContent(metadata)).toMatchObject({
      video: { kind: "mp4", src: mp4 },
      view360: frames,
    });
    // Saved directly in Medusa (never through the admin route): another host is not shown.
    expect(
      productContent({
        video_url: "https://evil.test/demo.mp4",
        view_360: frames.map((f) => f.replace(site.domains[0]!, "evil.test")),
      }),
    ).toMatchObject({ video: null, view360: [] });
  });

  it("cleared keys read as not written", () => {
    const { metadata } = saved("product_content", {
      pros: [],
      spec_pdf: "",
      summary_bn: "",
      bought_with: [],
      video_url: "",
      view_360: [],
    });
    expect(productContent(metadata)).toMatchObject({
      pros: [],
      specPdf: null,
      summaryBn: null,
      boughtWithHandles: [],
      video: null,
      view360: [],
    });
  });
});

describe("product details saved in admin (issue 297)", () => {
  const record = (body: unknown) => ({
    id: "prod_1",
    handle: "bullet-4mp",
    title: "Bullet 4MP",
    thumbnail: "/media/bullet.jpg",
    ...saved("product_details", body),
  });

  it("every saved value is shown: nothing is dropped or cut by the reader", () => {
    const key_specs = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [`Spec ${i}`, `Value ${i}`]),
    );
    const p = record({
      model_number: " DS-2CD1043G0-I ",
      mpn: "311315751",
      warranty: 120,
      features: Array.from({ length: 10 }, (_, i) => ` Feature ${i} `),
      key_specs,
      needs_photo: false,
    });
    const detail = toProductDetail(p, "en");
    expect(detail).toMatchObject({
      model: "DS-2CD1043G0-I",
      mpn: "311315751",
      warrantyMonths: 120,
      features: Array.from({ length: 10 }, (_, i) => `Feature ${i}`),
      keySpecs: key_specs,
      images: ["/media/bullet.jpg"],
    });
    expect(detail.specs).toEqual(
      Object.entries(key_specs).map(([label, value]) => ({ label, value })),
    );
    expect(toCardProduct(p)).toMatchObject({ warranty: true, image: "/media/bullet.jpg" });
  });

  it("the Featured switch puts the product first in the home row (issue 1118)", () => {
    const card = (id: string, body: unknown) => toCardProduct({ ...record(body), id });
    // Newest first, as the home page loads them.
    const list = [
      card("newest", { model_number: "A" }),
      card("off", { featured: false }),
      card("on", { featured: true }),
    ];
    const row = featured(list, 2);
    expect(row.map((p) => p.id)).toEqual(["on", "newest"]);
    expect(featuredSubtitle(row, undefined, "Hand-picked")).toBe("Hand-picked");
    // Switched off again: the newest lead, and the row no longer says "hand-picked".
    const off = featured([list[0]!, list[1]!, card("on", { featured: false })], 2);
    expect(off.map((p) => p.id)).toEqual(["newest", "off"]);
    expect(featuredSubtitle(off, undefined, "Hand-picked")).toBeUndefined();
  });

  it("the photo flag hides the photo; cleared keys read as not written", () => {
    expect(toProductDetail(record({ needs_photo: true }), "en")).toMatchObject({
      images: [],
      noindex: true,
    });
    const cleared = toProductDetail(
      record({ model_number: "", mpn: "", warranty: "", features: [], key_specs: {} }),
      "en",
    );
    expect(cleared).toMatchObject({
      model: null,
      mpn: null,
      warrantyMonths: null,
      features: [],
      specs: [],
      keySpecs: {},
    });
  });
});
