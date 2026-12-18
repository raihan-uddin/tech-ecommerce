import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CategoryTiles } from "../src/components/home/CategoryTiles.tsx";
import type { HeaderT } from "../src/components/shell/Header.tsx";
import { BrowseCategoriesBar } from "../src/components/shell/HeaderV1.tsx";
import { withTheme } from "../src/components/shell/ThemeCss.tsx";
import type { CategoryNode } from "../src/lib/catalog/categories.ts";
import { homeLayoutPlan } from "../src/lib/home-sections.ts";
import { headingFontCss, siteTheme } from "../src/lib/theme.ts";

// Theme & Layout switches of epic 855 PR 3 (issues 361, 362, 363): designed options only, and a
// theme saved before they existed shows the shop exactly as before.

describe("siteTheme layout switches", () => {
  const saved = { palette: "x", hero: "a", flags: {} };
  it("absent or unknown values keep today's look", () => {
    for (const value of [undefined, null, "", "V1", "d", "roboto", 1, ["b"], { v1: true }]) {
      const theme = siteTheme({
        ...saved,
        header: value,
        home_layout: value,
        login: value,
        heading_font: value,
      });
      expect(theme).toMatchObject({
        header: "v2",
        homeLayout: "a",
        login: "c",
        headingFont: "inter",
      });
    }
  });
  it("each designed option is taken", () => {
    expect(siteTheme({ ...saved, header: "v1" }).header).toBe("v1");
    for (const l of ["a", "b", "c"] as const) {
      expect(siteTheme({ ...saved, home_layout: l }).homeLayout).toBe(l);
      expect(siteTheme({ ...saved, login: l }).login).toBe(l);
    }
    for (const f of ["inter", "poppins", "montserrat"] as const) {
      expect(siteTheme({ ...saved, heading_font: f }).headingFont).toBe(f);
    }
  });
});

describe("heading font (issue 361)", () => {
  it("Inter adds nothing: the default page has no theme CSS", () => {
    expect(headingFontCss("inter")).toBe("");
    const body = <body>page</body>;
    expect(withTheme(siteTheme(null), body)).toBe(body);
  });
  it("a display font: only that family, for h1–h3, with its fallback and Hind Siliguri", () => {
    for (const [key, family, other] of [
      ["poppins", "Poppins", "Montserrat"],
      ["montserrat", "Montserrat", "Poppins"],
    ] as const) {
      const css = headingFontCss(key);
      expect(css).toMatch(/^:where\(h1,h2,h3\)\{font-family:/);
      expect(css).toContain(`"${family}", "${family} Fallback"`);
      // Bangla and ৳ fall through to Hind Siliguri; the other display font is never named.
      expect(css).toContain('"Hind Siliguri"');
      expect(css).not.toContain(other);
      // No free values: no colours, sizes or a way out of the style element.
      expect(css).not.toMatch(/#[0-9a-f]{3,6}|\d+px|<\//i);
    }
  });
  it("the page gets one inline style with the heading font, and the default palette stays", () => {
    const theme = siteTheme({ palette: "none", flags: {}, heading_font: "poppins" });
    expect(theme.css).toBe("");
    const html = renderToStaticMarkup(<html>{withTheme(theme, <body>page</body>)}</html>);
    expect(html).toContain("Poppins");
    expect(html.match(/<style/g)).toHaveLength(1);
  });
});

describe("home layout presets (issue 362)", () => {
  it("A Classic grid: icon strip, trust row, then the flash deal; promos stay", () => {
    expect(homeLayoutPlan("a", "a")).toEqual({
      flashBeforeHero: false,
      flashAfterTrust: true,
      categoryTiles: false,
      trust: true,
      promos: true,
    });
  });
  it("B Editorial: photo tiles; no trust row, flash deal or promos", () => {
    expect(homeLayoutPlan("b", "a")).toEqual({
      flashBeforeHero: false,
      flashAfterTrust: false,
      categoryTiles: true,
      trust: false,
      promos: false,
    });
  });
  it("C Deals-first: the flash deal before the hero, once", () => {
    const plan = homeLayoutPlan("c", "a");
    expect(plan.flashBeforeHero).toBe(true);
    expect(plan.flashAfterTrust).toBe(false);
    expect(plan.trust).toBe(true);
    expect(plan.promos).toBe(true);
  });
  it("hero B brings its own trust row in every layout", () => {
    for (const l of ["a", "b", "c"] as const) expect(homeLayoutPlan(l, "b").trust).toBe(false);
  });

  it("Editorial category tiles: five, photos first, links and labels from the catalogue", () => {
    const cats = Array.from({ length: 7 }, (_, i) => ({
      id: `c${i}`,
      name: `Cat ${i}`,
      href: `/c${i}`,
      icon: <svg data-icon={i} />,
      photo: i % 2 ? `/photo-${i}.webp` : null,
    }));
    const html = renderToStaticMarkup(<CategoryTiles title="Categories" categories={cats} />);
    const links = [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
    expect(links).toEqual(["/c1", "/c3", "/c5", "/c0", "/c2"]);
    expect(html).toContain('<h2 id="home-categories" class="sr-only">Categories</h2>');
    // Tokens only: no colour written into the markup.
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b/i);
    expect(renderToStaticMarkup(<CategoryTiles title="x" categories={[]} />)).toBe("");
  });
});

describe("header V1 category bar (issue 363)", () => {
  const t = ((key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key) as unknown as HeaderT;
  const node = (id: string, children: CategoryNode[] = []): CategoryNode => ({
    id,
    handle: id,
    name: id.toUpperCase(),
    path: `/${id}`,
    featured: false,
    children,
  });
  const categories = [
    node("cctv", [node("ip-camera"), node("dome")]),
    node("nvr"),
    ...Array.from({ length: 8 }, (_, i) => node(`more-${i}`)),
  ];
  const render = (extra: { offers?: boolean; builder?: boolean } = {}) =>
    renderToStaticMarkup(
      <BrowseCategoriesBar
        locale="en"
        t={t}
        categories={categories}
        offers={!!extra.offers}
        builder={!!extra.builder}
        scrimId="scrim"
      />,
    );

  it("a disclosure button for the vertical menu, closed until opened", () => {
    const html = render();
    expect(html).toMatch(
      /<button type="button" data-browse-trigger="true" aria-expanded="false" aria-controls="browse-nav-panel"/,
    );
    expect(html).toContain("browseCategories");
    expect(html).toContain('id="browse-nav-panel"');
  });

  it("every category is a link; one with sub-categories has a named group with its links", () => {
    const html = render();
    for (const c of categories) expect(html).toContain(`href="/${c.handle}"`);
    expect(html).toContain('role="group" aria-label="CCTV"');
    expect(html).toContain('href="/ip-camera"');
    expect(html).toContain('href="/dome"');
    // A category without sub-categories has no empty panel.
    expect(html).not.toContain('aria-label="NVR"');
  });

  it("Offers and the Package Builder only while they are on", () => {
    expect(render()).not.toContain('href="/offers"');
    expect(render()).not.toContain('href="/package-builder"');
    const on = render({ offers: true, builder: true });
    expect(on).toContain("offersDeals");
    expect(on).toContain(">builder<");
  });
});
