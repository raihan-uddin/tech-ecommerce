import { describe, expect, it, vi } from "vitest";
import { logoDataUrl, paletteColor } from "../src/lib/og-theme.ts";
import { site } from "../src/lib/site.ts";
import { fitLogo, isOwnImageUrl, siteTheme, themeLogoSets } from "../src/lib/theme.ts";

// Theme logo slots (issue 357): what the storefront accepts from the theme value, how the shell
// uses it, and the default social share image built from it.
const domain = site.domains[0]!;
const media = `https://media.${domain}/media-1.png`;
const builtIn = {
  light: { src: "/brand/a.svg", width: 266, height: 40 },
  dark: { src: "/brand/a-dark.svg", width: 266, height: 40 },
};

describe("siteTheme logos", () => {
  it("an uploaded logo on the shop's own domains is used; anything else is dropped", () => {
    const theme = siteTheme({
      logos: {
        light: { url: media, width: 400, height: 96 },
        dark: { url: "https://evil.example/x.png", width: 400, height: 96 },
        footer: { url: `http://media.${domain}/x.png`, width: 400, height: 96 },
      },
    });
    expect(theme.logos).toEqual({ light: { src: media, width: 400, height: 96 } });
  });

  it.each([
    { url: media, width: 0, height: 96 },
    { url: media, width: 1.5, height: 96 },
    { url: media, width: 400, height: 5000 },
    { url: `https://${domain}.evil.example/x.png`, width: 1, height: 1 },
    { url: `https://user@media.${domain}/x.png`, width: 1, height: 1 },
    { url: "javascript:alert(1)", width: 1, height: 1 },
    "x",
  ])("refuses %j", (bad) => {
    expect(siteTheme({ logos: { light: bad } }).logos).toEqual({});
  });

  it("isOwnImageUrl: https on the client's domains or subdomains, default port only", () => {
    expect(isOwnImageUrl(`https://${domain}/a.png`)).toBe(true);
    expect(isOwnImageUrl(`https://media.${domain}/a.png`)).toBe(true);
    expect(isOwnImageUrl(`https://media.${domain}:8443/a.png`)).toBe(false);
    expect(isOwnImageUrl(`https://not${domain}/a.png`)).toBe(false);
  });
});

describe("themeLogoSets", () => {
  it("no uploads: exactly the built-in logos", () => {
    expect(themeLogoSets({ logos: {} }, builtIn)).toEqual({ shell: builtIn, footer: builtIn });
  });

  it("each upload fitted to the 200x48 slot, never enlarged; empty slots keep the built-in", () => {
    const sets = themeLogoSets(
      {
        logos: {
          dark: { src: media, width: 1000, height: 240 },
          footer: { src: `${media}?f`, width: 100, height: 20 },
        },
      },
      builtIn,
    );
    expect(sets.shell).toEqual({
      light: builtIn.light,
      dark: { src: media, width: 200, height: 48 },
    });
    expect(sets.footer.dark).toEqual({ src: `${media}?f`, width: 100, height: 20 });
  });

  it("no footer upload: the footer uses the dark-background upload", () => {
    const sets = themeLogoSets(
      { logos: { dark: { src: media, width: 400, height: 48 } } },
      builtIn,
    );
    expect(sets.footer.dark).toEqual({ src: media, width: 200, height: 24 });
  });

  it("fitLogo keeps the aspect ratio", () => {
    expect(fitLogo({ src: "x", width: 96, height: 96 }, 200, 48)).toEqual({
      src: "x",
      width: 48,
      height: 48,
    });
  });
});

describe("social share image", () => {
  it("paletteColor reads the light value of a palette's CSS", () => {
    const palettes = JSON.parse(process.env.TN_PALETTES!) as Record<string, string>;
    for (const css of Object.values(palettes)) {
      expect(paletteColor(css, "brand-primary-dark")).toMatch(/^#[0-9a-fA-F]{3,8}$/);
    }
    expect(
      paletteColor("[data-theme=x]{--tn-brand-primary-dark: var(--y);}", "brand-primary-dark"),
    ).toBeNull();
  });

  it("logoDataUrl: PNG as is, WebP converted, foreign hosts and SVG refused", async () => {
    const ok = (type: string) =>
      vi.fn(
        async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": type } }),
      );
    const logo = { src: media, width: 400, height: 96 };
    expect(await logoDataUrl(logo, ok("image/png") as unknown as typeof fetch)).toBe(
      "data:image/png;base64,AQID",
    );
    const toPng = vi.fn(async () => Buffer.from([9]));
    expect(await logoDataUrl(logo, ok("image/webp") as unknown as typeof fetch, toPng)).toBe(
      "data:image/png;base64,CQ==",
    );
    const fetchFn = ok("image/png");
    expect(
      await logoDataUrl(
        { ...logo, src: "https://evil.example/x.png" },
        fetchFn as unknown as typeof fetch,
      ),
    ).toBeNull();
    expect(fetchFn).not.toHaveBeenCalled();
    expect(await logoDataUrl(logo, ok("image/svg+xml") as unknown as typeof fetch)).toBeNull();
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await logoDataUrl(logo, down as unknown as typeof fetch)).toBeNull();
  });
});
