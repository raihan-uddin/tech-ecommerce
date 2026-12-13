import { describe, expect, it } from "vitest";
import { featuredCategories, llmsTxt, showroomLine } from "../src/lib/llms-txt.ts";

describe("llmsTxt (issue 1098)", () => {
  it("writes the llmstxt.org layout: title, summary, then link sections", () => {
    const out = llmsTxt({
      name: "Shop",
      summary: "CCTV at Shop.",
      shop: [{ title: "Home", url: "https://shop.test/" }],
      categories: [{ title: "IP cameras", url: "https://shop.test/ip-camera" }],
      showrooms: ["Showroom: Shop 1, Dhaka. Phone: 01700-000000"],
      info: [{ title: "Warranty", url: "https://shop.test/warranty" }],
      sitemaps: [{ title: "products", url: "https://shop.test/sitemaps/products.xml" }],
    });
    expect(out).toBe(
      [
        "# Shop",
        "> CCTV at Shop.",
        "## Shop\n\n- [Home](https://shop.test/)",
        "## Categories\n\n- [IP cameras](https://shop.test/ip-camera)",
        "## Showroom\n\n- Showroom: Shop 1, Dhaka. Phone: 01700-000000",
        "## Help and policies\n\n- [Warranty](https://shop.test/warranty)",
        "## Sitemaps\n\n- [products](https://shop.test/sitemaps/products.xml)",
      ].join("\n\n") + "\n",
    );
  });

  it("leaves out a section with no links", () => {
    const out = llmsTxt({
      name: "Shop",
      summary: "S",
      shop: [],
      categories: [],
      showrooms: [],
      info: [],
      sitemaps: [],
    });
    expect(out).toBe("# Shop\n\n> S\n");
  });
});

describe("showroomLine and featuredCategories (issue 532)", () => {
  it("writes only what the config has: no phone, no empty parts", () => {
    expect(
      showroomLine({ name: "Showroom", street: "Shop 1", locality: "Dhaka", phone: "017" }),
    ).toBe("Showroom: Shop 1, Dhaka. Phone: 017");
    expect(showroomLine({ name: "Showroom", street: "", locality: "Dhaka" })).toBe(
      "Showroom: Dhaka",
    );
    expect(showroomLine({ name: "Showroom", street: "A", locality: "B", phone: " " })).toBe(
      "Showroom: A, B",
    );
  });

  it("lists each featured category once, hero slides first, capped", () => {
    const home = {
      heroSlides: [
        { category: "ip-camera", tab: { en: "IP cameras" } },
        { category: "nvr", tab: { en: "NVR" } },
      ],
      shopByNeed: [
        { category: "nvr", title: { en: "Recorders" } },
        { category: "ups", title: { en: "Power" } },
      ],
      shopByPlace: [{ category: "home", title: { en: " " } }],
    };
    expect(featuredCategories(home, "https://shop.test")).toEqual([
      { title: "IP cameras", url: "https://shop.test/ip-camera" },
      { title: "NVR", url: "https://shop.test/nvr" },
      { title: "Power", url: "https://shop.test/ups" },
    ]);
    expect(featuredCategories(home, "https://shop.test", 1)).toHaveLength(1);
    expect(featuredCategories({ heroSlides: [], shopByNeed: [], shopByPlace: [] }, "x")).toEqual(
      [],
    );
  });

  it("leaves the showroom out when the config has none", () => {
    const out = llmsTxt({
      name: "S",
      summary: "s",
      shop: [],
      categories: [],
      showrooms: [],
      info: [],
      sitemaps: [],
    });
    expect(out).not.toContain("Showroom");
  });
});
