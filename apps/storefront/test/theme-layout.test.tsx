import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
// The clock's own chunk (next/dynamic) renders nothing in a plain static render; the markup is the
// clock's. The real server render with the chunk is checked in e2e (theme.spec.ts, layout C).
vi.mock("../src/components/shell/SaleBarClockLazy.tsx", async () => ({
  SaleBarClockLazy: (await import("../src/components/shell/SaleBarClock.tsx")).SaleBarClock,
}));
import { CampaignTiles } from "../src/components/home/CampaignTiles.tsx";
import { CategoryTiles } from "../src/components/home/CategoryTiles.tsx";
import { SaleBar } from "../src/components/shell/SaleBar.tsx";
import { pickSaleBar, type Campaign } from "../src/lib/catalog/campaigns.ts";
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
  it("Inter adds nothing: the default page has only its palette's CSS", () => {
    expect(headingFontCss("inter")).toBe("");
    const theme = siteTheme(null);
    const html = renderToStaticMarkup(<html>{withTheme(theme, <body>page</body>)}</html>);
    expect(html).toContain(theme.css);
    expect(html).not.toContain(":where(h1,h2,h3)");
  });
  it("a display font: only that family, for h1–h3, with its fallback and Hind Siliguri", () => {
    for (const [key, family, other] of [
      ["poppins", "Poppins", "Montserrat"],
      ["montserrat", "Montserrat", "Poppins"],
    ] as const) {
      const css = headingFontCss(key);
      // The display-font token, above a palette's own, and h1–h3 use the token.
      expect(css).toMatch(/^:root:root\{--tn-font-display:/);
      expect(css).toContain(":where(h1,h2,h3){font-family:var(--tn-font-display)}");
      expect(css).toContain(`"${family}", "${family} Fallback"`);
      // Bangla and ৳ fall through to Hind Siliguri; the other display font is never named.
      expect(css).toContain('"Hind Siliguri"');
      expect(css).not.toContain(other);
      // No free values: no colours, sizes or a way out of the style element.
      expect(css).not.toMatch(/#[0-9a-f]{3,6}|\d+px|<\//i);
    }
  });
  it("the page gets one inline style: the default palette and the heading font", () => {
    const theme = siteTheme({ palette: "none", flags: {}, heading_font: "poppins" });
    expect(theme.css).toBe(siteTheme(null).css);
    const html = renderToStaticMarkup(<html>{withTheme(theme, <body>page</body>)}</html>);
    expect(html).toContain("Poppins");
    expect(html).toContain(theme.css);
    expect(html.match(/<style/g)).toHaveLength(1);
  });
});

describe("home layout presets (issue 362)", () => {
  it("A Classic grid: hero, icon strip, trust row, then the flash deal; promos stay", () => {
    expect(homeLayoutPlan("a", "a")).toEqual({
      flashFirst: false,
      hero: true,
      campaignTiles: false,
      flashAfterTrust: true,
      categoryTiles: false,
      trust: true,
      promos: true,
    });
  });
  it("B Editorial: photo tiles; no trust row, flash deal or promos", () => {
    expect(homeLayoutPlan("b", "a")).toEqual({
      flashFirst: false,
      hero: true,
      campaignTiles: false,
      flashAfterTrust: false,
      categoryTiles: true,
      trust: false,
      promos: false,
    });
  });
  it("C Deals-first: the flash deal first, campaign tiles instead of the hero, once each", () => {
    for (const hero of ["a", "b", "c"] as const) {
      expect(homeLayoutPlan("c", hero)).toEqual({
        flashFirst: true,
        hero: false,
        campaignTiles: true,
        flashAfterTrust: false,
        categoryTiles: false,
        // No hero, so the trust row is the page's own even with hero B chosen.
        trust: true,
        promos: true,
      });
    }
  });
  it("hero B brings its own trust row where it is shown", () => {
    expect(homeLayoutPlan("a", "b").trust).toBe(false);
    expect(homeLayoutPlan("b", "b").trust).toBe(false);
  });

  it("Deals-first campaign tiles: the first three slides, one link each, tokens only", () => {
    const slides = Array.from({ length: 4 }, (_, i) => ({
      tab: `Tab ${i}`,
      title: `Offer ${i}`,
      photo: i === 1 ? null : `/p${i}.webp`,
      image: i === 2 ? "/brand/banners/b.webp" : undefined,
      artwork: i === 2,
      cta: { label: "Shop now", href: `/c${i}` },
    }));
    const html = renderToStaticMarkup(<CampaignTiles label="Current offers" slides={slides} />);
    expect(html).toContain('<section aria-label="Current offers" data-testid="campaign-tiles">');
    expect([...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1])).toEqual([
      "/c0",
      "/c1",
      "/c2",
    ]);
    // An artwork banner: its words are in the image, the link is named by the title.
    expect(html).toContain('<span class="sr-only">Offer 2</span>');
    expect(html).not.toMatch(/#[0-9a-f]{3,6}\b/i);
    expect(renderToStaticMarkup(<CampaignTiles label="x" slides={[]} />)).toBe("");
  });

  it("sale bar: only what runs, campaign first, then the deal, then a coupon alone", () => {
    const now = Date.parse("2026-12-19T06:00:00Z");
    const campaign = {
      slug: "winter-sale",
      enabled: true,
      title: { en: "Winter sale", bn: "শীতের সেল" },
      startsAt: "2026-12-18T00:00:00Z",
      endsAt: "2026-12-21T00:00:00Z",
      products: ["x"],
    } as unknown as Campaign;
    const deal = { ends_at: "2026-12-19T09:00:00Z", products: [{}] };
    const raw = {
      code: "SAVE5",
      type: "fixed" as const,
      value: 500,
      selectedProducts: false,
      minimum: null,
      endsAt: "2026-12-20T00:00:00Z",
    };
    const coupon = { code: "SAVE5", type: "fixed", value: 500, endsAt: "2026-12-20T00:00:00Z" };
    // The coupon ends before the campaign: the bar expires with the coupon.
    expect(pickSaleBar({ campaigns: [campaign], deal, coupons: [raw], now })).toEqual({
      title: campaign.title,
      endsAt: "2026-12-21T00:00:00Z",
      path: "/campaign/winter-sale",
      coupon,
      expiresAt: "2026-12-20T00:00:00Z",
    });
    expect(pickSaleBar({ campaigns: [], deal, coupons: [], now })).toEqual({
      title: null,
      endsAt: deal.ends_at,
      path: "/deals",
      coupon: null,
      expiresAt: deal.ends_at,
    });
    expect(pickSaleBar({ campaigns: [], deal: null, coupons: [raw], now })).toEqual({
      title: null,
      endsAt: null,
      path: "/offers",
      coupon,
      expiresAt: raw.endsAt,
    });
    // An open-ended coupon alone: nothing ends, nothing to expire.
    expect(
      pickSaleBar({ campaigns: [], deal: null, coupons: [{ ...raw, endsAt: null }], now })
        ?.expiresAt,
    ).toBeNull();
    // An ended deal, an empty one or a campaign not started: no bar.
    const later = { ...campaign, startsAt: "2026-12-20T00:00:00Z" } as Campaign;
    expect(
      pickSaleBar({
        campaigns: [later],
        deal: { ends_at: "2026-12-19T05:00:00Z", products: [{}] },
        coupons: [],
        now,
      }),
    ).toBeNull();
    expect(
      pickSaleBar({ campaigns: [], deal: { ...deal, products: [] }, coupons: [], now }),
    ).toBeNull();
  });

  it("sale bar coupon: only one without conditions (the bar cannot show terms)", () => {
    const now = Date.parse("2026-12-19T06:00:00Z");
    const deal = { ends_at: "2026-12-19T09:00:00Z", products: [{}] };
    const base = {
      type: "percentage" as const,
      value: 10,
      selectedProducts: false,
      minimum: null,
      endsAt: null,
    };
    const minimum = { ...base, code: "MIN", minimum: 5000 };
    const selected = { ...base, code: "SEL", selectedProducts: true };
    const ended = { ...base, code: "OLD", endsAt: "2026-12-19T05:00:00Z" };
    const plain = { ...base, code: "ALL" };
    // Conditional coupons are skipped; the first plain one is named.
    expect(
      pickSaleBar({ campaigns: [], deal, coupons: [minimum, selected, ended, plain], now })?.coupon
        ?.code,
    ).toBe("ALL");
    // None qualifies: the deal's bar has no coupon line, and a coupon alone makes no bar.
    expect(
      pickSaleBar({ campaigns: [], deal, coupons: [minimum, selected], now })?.coupon,
    ).toBeNull();
    expect(
      pickSaleBar({ campaigns: [], deal: null, coupons: [minimum, selected], now }),
    ).toBeNull();
  });

  it("sale bar markup: one link, the clock hidden from screen readers, the end in words", () => {
    const labels = {
      region: "Current offer",
      flash: "Flash Deals",
      endsIn: "ends in",
      clock: "{d}d : {h}h : {m}m",
      endsAt: (date: string) => `Ends ${date}`,
      code: (code: string, off: string) => `Use code ${code} — ${off}`,
      offAmount: (amount: string) => `${amount} off`,
      offPercent: (n: string) => `${n}% off`,
    };
    const html = renderToStaticMarkup(
      <SaleBar
        locale="en"
        labels={labels}
        offer={{
          title: { en: "Winter sale", bn: "শীতের সেল" },
          endsAt: "2026-12-21T00:00:00Z",
          path: "/campaign/winter-sale",
          coupon: { code: "SAVE5", type: "percentage", value: 5, endsAt: null },
          expiresAt: "2026-12-21T00:00:00Z",
        }}
      />,
    );
    expect(html).toContain('<aside aria-label="Current offer" data-testid="sale-bar"');
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('href="/campaign/winter-sale"');
    expect(html).toContain("Winter sale");
    expect(html).toMatch(
      /<span aria-hidden="true" data-testid="sale-bar-clock"[^>]*>--d : --h : --m</,
    );
    expect(html).toContain('<time dateTime="2026-12-21T00:00:00Z">Ends ');
    expect(html).toContain("Use code SAVE5 — 5% off");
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

  it("a disclosure button for the vertical menu; the panel is display:none until opened", () => {
    const html = render();
    // No state in the HTML (without JS hover and focus open it); BrowseMenu adds aria-expanded.
    expect(html).not.toContain("aria-expanded");
    expect(html).toMatch(/id="browse-nav-panel" data-browse-panel="true" class="[^"]*\bhidden\b/);
    // Hidden by display, never by visibility: a visible child of an invisible parent stays
    // clickable and reachable with Tab.
    expect(html).not.toMatch(/[\s"]invisible[\s"]|:visible[\s"]|opacity-0/);
    expect(html).toMatch(
      /<button type="button" data-browse-trigger="true" aria-controls="browse-nav-panel"/,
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
