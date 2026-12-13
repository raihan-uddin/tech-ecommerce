import { describe, expect, it } from "vitest";
import { llmsTxt } from "../src/lib/llms-txt.ts";

describe("llmsTxt (issue 1098)", () => {
  it("writes the llmstxt.org layout: title, summary, then link sections", () => {
    const out = llmsTxt({
      name: "Shop",
      summary: "CCTV at Shop.",
      shop: [{ title: "Home", url: "https://shop.test/" }],
      info: [{ title: "Warranty", url: "https://shop.test/warranty" }],
      sitemaps: [{ title: "products", url: "https://shop.test/sitemaps/products.xml" }],
    });
    expect(out).toBe(
      [
        "# Shop",
        "> CCTV at Shop.",
        "## Shop\n\n- [Home](https://shop.test/)",
        "## Help and policies\n\n- [Warranty](https://shop.test/warranty)",
        "## Sitemaps\n\n- [products](https://shop.test/sitemaps/products.xml)",
      ].join("\n\n") + "\n",
    );
  });

  it("leaves out a section with no links", () => {
    const out = llmsTxt({ name: "Shop", summary: "S", shop: [], info: [], sitemaps: [] });
    expect(out).toBe("# Shop\n\n> S\n");
  });
});
