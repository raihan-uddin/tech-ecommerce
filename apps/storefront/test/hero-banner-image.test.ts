import { contrastRatio } from "@technova/tokens";
import tokens from "@technova/tokens/tokens.json" with { type: "json" };
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Slide } from "../src/components/home/Hero.tsx";
import {
  BACKDROP_ALPHA,
  HeroBanners,
  type HeroBanner,
  type HeroSlide,
} from "../src/components/home/HeroParts.tsx";

// Banner photos in the home hero (issue 848): with `image`, the slide and the side banner show the
// photo full-bleed under a navy shade instead of the product photo; without it, as before.

const slide: HeroSlide = {
  tab: "Hard disks",
  title: "Hard disks for every recorder",
  subtitle: "Surveillance hard disks",
  photo: "https://media.test/hdd.png",
  cta: { label: "Shop hard disks", href: "/hard-disk-storage" },
};
const labels = { tabs: "Hero slides", starting: (p: string) => p, from: (p: string) => p };
// Hero A's slides (the slider around them loads in the browser).
const hero = (slides: HeroSlide[]) =>
  slides
    .map((s, i) => renderToStaticMarkup(createElement(Slide, { slide: s, first: i === 0, labels })))
    .join("");
const banners = (items: HeroBanner[]) =>
  renderToStaticMarkup(createElement(HeroBanners, { banners: items, className: "" }));

describe("hero banner photos", () => {
  it("without an image: the product photo tile, no backdrop", () => {
    const html = hero([slide]);
    expect(html).toContain("hdd.png");
    expect(html).toContain("object-contain");
    expect(html).not.toContain("<picture>");
  });

  it("with an image: the photo full-bleed (cover, right), the phone crop, the first one eager and high priority", () => {
    const html = hero([
      {
        ...slide,
        image: "/brand/banners/hero-hard-disks.webp",
        imageMobile: "/brand/banners/hero-hard-disks-mobile.webp",
      },
      { ...slide, tab: "Wi-Fi", image: "/brand/banners/hero-wifi-cameras.webp" },
    ]);
    expect(html).not.toContain("hdd.png");
    expect(html).toContain("object-cover object-right");
    expect(html).toMatch(
      /<source media="\(max-width: 767px\)" srcSet="[^"]*hero-hard-disks-mobile/,
    );
    const imgs = [...html.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
    expect(imgs[0]).toContain('fetchPriority="high"');
    expect(imgs[0]).toContain('loading="eager"');
    expect(imgs[0]).toContain('alt=""');
    expect(imgs[1]).toContain('loading="lazy"');
    expect(imgs[1]).not.toContain("fetchPriority");
  });

  it("side banners: the image behind the text, or the product photo as before", () => {
    const base = { title: "UPS & power", cta: { label: "Shop power", href: "/ups-power" } };
    expect(banners([{ ...base, photo: "https://media.test/ups.png" }])).toContain("ups.png");
    const html = banners([
      { ...base, photo: "https://media.test/ups.png", image: "/brand/banners/side-ups-power.webp" },
    ]);
    expect(html).toContain("side-ups-power.webp");
    expect(html).not.toContain("ups.png");
    expect(html).toContain('loading="lazy"');
  });
});

describe("text over a banner photo stays readable (WCAG AA 4.5:1)", () => {
  type Theme = { id: string; colors: Record<string, Record<string, string>> };
  // The worst photo under the text is pure white; the shade is surface-hero at its lowest opacity
  // where text sits (phones: the even shade; wider screens: the gradient over the text column).
  const over = (hex: string, alpha: number) => {
    const c = (i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    const mixed = [0, 1, 2].map((i) => Math.round(c(i) * alpha + 255 * (1 - alpha)));
    return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  };
  for (const theme of tokens.themes as Theme[]) {
    for (const [mode, colors] of Object.entries(theme.colors)) {
      it(`${theme.id} (${mode})`, () => {
        const alpha = Math.min(BACKDROP_ALPHA.even, BACKDROP_ALPHA.textColumn);
        const bg = over(colors["surface-hero"]!, alpha);
        for (const text of ["text-inverse", "text-inverse-muted"]) {
          expect(
            [text, contrastRatio(colors[text]!, bg)],
            `${theme.id} ${mode} ${text} on ${bg}`,
          ).toEqual([text, expect.toSatisfy((r: number) => r >= 4.5)]);
        }
      });
    }
  }
});
