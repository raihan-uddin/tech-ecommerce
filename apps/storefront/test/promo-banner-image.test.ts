import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PromoBanners, type PromoBanner } from "../src/components/home/PromoBanners.tsx";

// Promo banner photos from admin → Home banners (issue 1081): the uploaded photo fills the circle;
// without one, the category's product photo or its icon, as before.

const base: PromoBanner = {
  title: "UPS",
  cta: { label: "Shop", href: "/power/ups-power" },
  art: createElement("svg", { "data-art": "" }),
};
const html = (b: Partial<PromoBanner>) =>
  renderToStaticMarkup(
    createElement(PromoBanners, { label: "Offers", banners: [{ ...base, ...b }] }),
  );

describe("promo banner photo (issue 1081)", () => {
  it("shows the uploaded photo, covering the circle, lazy and decorative", () => {
    const out = html({
      image: "https://media.shop.example/banners/promo.webp",
      photo: "https://media.shop.example/p.webp",
    });
    expect(out).toContain("promo.webp");
    expect(out).not.toContain("p.webp&amp;");
    expect(out).toContain("object-cover");
    expect(out).toContain('loading="lazy"');
    expect(out).toContain('alt=""');
  });

  it("keeps the product photo or the icon without one", () => {
    expect(html({ photo: "https://media.shop.example/p.webp" })).toContain("object-contain");
    expect(html({})).toContain("data-art");
  });
});
