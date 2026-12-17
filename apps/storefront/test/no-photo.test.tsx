import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CartThumb } from "../src/components/cart/CartThumb.tsx";
import { NoPhoto } from "../src/components/product/NoPhoto.tsx";
import { SimilarSideList } from "../src/components/product/SimilarSideList.tsx";
import type { CardProduct } from "../src/lib/catalog/products.ts";

// Issue 1310: a product without a photo shows the one shared placeholder (theme surface, a
// decorative camera) in the photo's box, never an empty square.
const product = (image: string | null): CardProduct => ({
  id: image ? "p1" : "p2",
  path: image ? "/with-photo" : "/no-photo",
  title: image ? "With photo" : "No photo",
  image,
  price: 1000,
  stock: "in_stock",
  specs: [],
  noindex: false,
  perMetre: false,
  featured: false,
  createdAt: "2026-12-01T00:00:00.000Z",
});

describe("NoPhoto", () => {
  it("fills the photo's box with theme tokens and a decorative camera", () => {
    const html = renderToStaticMarkup(<NoPhoto />);
    expect(html).toContain('data-testid="no-photo" aria-hidden="true"');
    expect(html).toMatch(/class="[^"]*size-full[^"]*bg-surface-page[^"]*text-fg-muted/);
    expect(html).toMatch(/<svg[^>]*aria-hidden="true"/);
    // No caption unless asked for, and no colour or size outside the theme classes.
    expect(html).not.toContain("text-caption");
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b/i);
  });

  it("shows the caption where there is room for it", () => {
    expect(renderToStaticMarkup(<NoPhoto label="Photo coming soon" />)).toContain(
      '<span class="text-caption">Photo coming soon</span>',
    );
  });
});

describe("product lists without a photo", () => {
  it("the similar side list shows the placeholder only for the product without one", () => {
    const html = renderToStaticMarkup(
      <SimilarSideList
        title="More similar products"
        products={[product("/brand/favicon.svg"), product(null)]}
        hrefOf={(p) => p}
        perMetre="/ m"
      />,
    );
    expect(html.match(/data-testid="no-photo"/g)).toHaveLength(1);
    expect(html.indexOf('data-testid="no-photo"')).toBeGreaterThan(html.indexOf("/no-photo"));
    expect(html).not.toContain("compare-toggle");
  });

  it("each similar row has its own + Compare, outside the product link (issue 192)", () => {
    const html = renderToStaticMarkup(
      <SimilarSideList
        title="More similar products"
        products={[product("/brand/favicon.svg"), product(null)]}
        hrefOf={(p) => p}
        perMetre="/ m"
        compare={{
          prefix: "/compare",
          toggle: (title) => `Compare ${title}`,
          labels: {
            text: "+ Compare",
            full: "Full",
            added: "Added",
            view: "View",
          },
        }}
      />,
    );
    const buttons = html.match(/data-testid="compare-toggle"/g) ?? [];
    expect(buttons).toHaveLength(2);
    expect(html).toContain('aria-label="Compare With photo"');
    expect(html).toContain('aria-label="Compare No photo"');
    expect(html).toContain("+ Compare");
    // The control is a sibling of the product link, not nested inside it.
    for (const row of html.split("<li").slice(1)) {
      expect(row.indexOf("compare-toggle")).toBeGreaterThan(row.indexOf("</a>"));
    }
  });

  it("cart, checkout and order thumbnails show it in their own box", () => {
    const html = renderToStaticMarkup(<CartThumb size={56} card />);
    expect(html).toMatch(/^<span class="[^"]*size-14[^"]*"><span data-testid="no-photo"/);
    expect(renderToStaticMarkup(<CartThumb src="/brand/favicon.svg" />)).not.toContain("no-photo");
  });
});
