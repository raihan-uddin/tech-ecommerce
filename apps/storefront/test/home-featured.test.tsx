import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FeaturedSection } from "../src/components/home/FeaturedSection.tsx";

// Issue 136: every home section shows its products or is left out, never a heading over nothing.
describe("FeaturedSection", () => {
  const link = { href: "/cctv-camera", label: "View all" };

  it("is left out when there are no products", () => {
    const html = renderToStaticMarkup(
      <FeaturedSection title="Featured Products" subtitle="Hand-picked" link={link}>
        {null}
      </FeaturedSection>,
    );
    expect(html).toBe("");
  });

  it("shows its heading, link and products", () => {
    const html = renderToStaticMarkup(
      <FeaturedSection title="Featured Products" link={link}>
        <ul data-testid="product-grid" />
      </FeaturedSection>,
    );
    expect(html).toContain('aria-labelledby="home-featured"');
    expect(html).toContain("Featured Products");
    expect(html).toContain('href="/cctv-camera"');
    expect(html).toContain('data-testid="product-grid"');
  });

  it("says so when the products could not be read, instead of hiding it", () => {
    const html = renderToStaticMarkup(
      <FeaturedSection title="Featured Products" unavailable="Temporarily unavailable">
        {null}
      </FeaturedSection>,
    );
    expect(html).toContain(
      '<p role="status" class="text-fg-secondary">Temporarily unavailable</p>',
    );
  });
});
