import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { logoDataUrl, paletteColor, sniffLogo, toCheckedPng } from "../src/lib/og-theme.ts";
import { site } from "../src/lib/site.ts";
import {
  fitLogo,
  isMediaImageUrl,
  isOwnImageUrl,
  siteTheme,
  themeLogoSets,
} from "../src/lib/theme.ts";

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

  const image = (format: "png" | "webp" | "jpeg") =>
    // A tiny test image: the colour does not matter (sharp's RGB object, not a CSS value).
    sharp({ create: { width: 8, height: 4, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .toFormat(format)
      .toBuffer();
  /** A fetch that answers `body`, whatever Content-Type it claims. */
  const serve = (body: Uint8Array, type = "image/png") =>
    vi.fn(async () => new Response(new Uint8Array(body), { headers: { "content-type": type } }));
  const logo = { src: media, width: 400, height: 96 };
  const isPng = (url: string | null) =>
    !!url && Buffer.from(url.split(",")[1]!, "base64").subarray(1, 4).toString() === "PNG";

  it("logoDataUrl: PNG, JPEG and WebP by their bytes, always re-encoded as PNG", async () => {
    for (const format of ["png", "jpeg", "webp"] as const) {
      const url = await logoDataUrl(logo, serve(await image(format), "text/html") as never);
      expect([format, isPng(url)]).toEqual([format, true]);
    }
  });

  it("logoDataUrl: the Content-Type is not trusted; SVG, junk and a lying header are refused", async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>');
    expect(await logoDataUrl(logo, serve(svg, "image/png") as never)).toBeNull();
    expect(await logoDataUrl(logo, serve(new Uint8Array([1, 2, 3])) as never)).toBeNull();
    // PNG magic bytes in front of something sharp cannot decode.
    const fake = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(64, 7)]);
    expect(await logoDataUrl(logo, serve(fake) as never)).toBeNull();
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await logoDataUrl(logo, down as never)).toBeNull();
  });

  it("logoDataUrl: fetched from the media host only (not the shop, another subdomain or host)", async () => {
    const png = await image("png");
    for (const src of [
      `https://${domain}/x.png`,
      `https://www.${domain}/x.png`,
      `https://api.${domain}/x.png`,
      "https://evil.example/x.png",
      `http://media.${domain}/x.png`,
    ]) {
      const fetchFn = serve(png);
      expect([src, await logoDataUrl({ ...logo, src }, fetchFn as never)]).toEqual([src, null]);
      expect(fetchFn).not.toHaveBeenCalled();
    }
    expect(isMediaImageUrl(`https://media.${domain}/x.png`)).toBe(true);
    expect(isMediaImageUrl(`https://cdn.media.${domain}/x.png`)).toBe(false);
  });

  it("sniffLogo and toCheckedPng: sharp must agree with the bytes", async () => {
    expect(sniffLogo(await image("webp"))).toBe("webp");
    expect(sniffLogo(Buffer.from("GIF89a"))).toBeNull();
    // JPEG bytes declared as PNG: refused.
    expect(await toCheckedPng(await image("jpeg"), "png")).toBeNull();
  });
});
