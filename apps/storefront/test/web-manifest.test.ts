import { describe, expect, it } from "vitest";
import { themeColor } from "../src/lib/brand-image.ts";
import { site } from "../src/lib/site.ts";
import { siteIcons, viewportThemeColor, webManifest } from "../src/lib/web-manifest.ts";

describe("web manifest (issue 705)", () => {
  const m = webManifest(site, {
    theme: themeColor("brand-primary"),
    background: themeColor("surface-page"),
  });

  it("takes the name from the client and the colours from its theme tokens", () => {
    expect(m.name).toBe(site.name);
    expect(m.short_name).toBe(site.name);
    expect(m.theme_color).toBe(themeColor("brand-primary"));
    expect(m.background_color).toBe(themeColor("surface-page"));
    expect(m.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(m.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("lists the client's favicon and the generated PNG icons", () => {
    expect(m.icons?.map((i) => i.src)).toEqual([
      `/brand/${site.logos.favicon}`,
      "/favicon.ico",
      "/apple-icon",
      "/brand-icon/192.png",
      "/brand-icon/512.png",
      "/brand-icon/maskable-512.png",
    ]);
    const sizes = m.icons?.filter((i) => i.type === "image/png").map((i) => i.sizes);
    expect(sizes).toContain("192x192");
    expect(sizes).toContain("512x512");
    expect(m.start_url).toBe("/");
    expect(m.display).toBe("standalone");
  });

  it("has a 512 px maskable icon (issue 1263)", () => {
    const maskable = m.icons?.filter((i) => i.purpose === "maskable");
    expect(maskable).toEqual([
      {
        src: "/brand-icon/maskable-512.png",
        type: "image/png",
        sizes: "512x512",
        purpose: "maskable",
      },
    ]);
  });
});

describe("theme-color meta (issue 1263)", () => {
  // Two different colours of the client's theme (tests use tokens too, never copied hex).
  const brand = themeColor("brand-primary");
  const page = themeColor("surface-page");

  it("is the manifest's theme colour when light and dark are the same", () => {
    expect(viewportThemeColor({ light: brand, dark: brand })).toBe(brand);
  });

  it("adds a prefers-color-scheme value per appearance when dark differs", () => {
    expect(viewportThemeColor({ light: brand, dark: page })).toEqual([
      { media: "(prefers-color-scheme: light)", color: brand },
      { media: "(prefers-color-scheme: dark)", color: page },
    ]);
  });

  it("reads light and dark colours from the client's theme tokens", () => {
    expect(brand).toMatch(/^#[0-9a-f]{6}$/i);
    expect(themeColor("brand-primary", "dark")).toMatch(/^#[0-9a-f]{6}$/i);
    expect(themeColor("surface-page", "dark")).not.toBe(page);
  });

  it("issue 1448: each palette's own colours; a palette this build lacks gives the default", () => {
    const palettes = JSON.parse(process.env.TN_PALETTES!) as Record<string, string>;
    expect(Object.keys(palettes).length).toBeGreaterThan(1);
    for (const [id, css] of Object.entries(palettes)) {
      // The palette's light value, as the page's inline CSS sets it.
      const light = /--tn-brand-primary:\s*(#[0-9a-fA-F]+)/.exec(css)![1];
      expect([id, themeColor("brand-primary", "light", id)]).toEqual([id, light]);
    }
    expect(themeColor("brand-primary", "light", "no-such-palette")).toBe(brand);
    expect(themeColor("brand-primary", "light", site.theme)).toBe(brand);
  });
});

describe("icons from the uploaded square mark (issue 1423)", () => {
  const colors = { theme: themeColor("brand-primary"), background: themeColor("surface-page") };

  it("no mark: the manifest and icon links are exactly the built-in ones", () => {
    expect(webManifest(site, colors, null)).toEqual(webManifest(site, colors));
    expect(siteIcons(site, null)).toEqual({
      icon: [
        { url: `/brand/${site.logos.favicon}`, type: "image/svg+xml" },
        { url: "/favicon.ico", sizes: "48x48", type: "image/png" },
      ],
      apple: { url: "/apple-icon", sizes: "180x180", type: "image/png" },
    });
  });

  it("a mark: PNG icons only, each address carrying the mark's version", () => {
    const m = webManifest(site, colors, "abc123");
    expect(m.icons?.map((i) => i.src)).toEqual([
      "/favicon.ico?v=abc123",
      "/apple-icon?v=abc123",
      "/brand-icon/192.png?v=abc123",
      "/brand-icon/512.png?v=abc123",
      "/brand-icon/maskable-512.png?v=abc123",
    ]);
    expect(siteIcons(site, "abc123")).toEqual({
      icon: [{ url: "/favicon.ico?v=abc123", sizes: "48x48", type: "image/png" }],
      apple: { url: "/apple-icon?v=abc123", sizes: "180x180", type: "image/png" },
    });
  });
});
