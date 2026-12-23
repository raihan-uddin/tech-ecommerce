import { contrastRatio } from "@technova/tokens";
import tokens from "@technova/tokens/tokens.json" with { type: "json" };
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Slide } from "../src/components/home/Hero.tsx";
import { HeroC } from "../src/components/home/HeroC.tsx";
import {
  BACKDROP_ALPHA,
  HeroBanners,
  localisedImages,
  type HeroBanner,
  type HeroSlide,
} from "../src/components/home/HeroParts.tsx";

// The slider loads in the browser (next/dynamic); render it directly here.
vi.mock("../src/components/home/HeroSliderLazy.tsx", async () => ({
  HeroSliderLazy: (await import("../src/components/home/HeroSlider.tsx")).HeroSlider,
}));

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
    // Preloaded from the head (issue 1098): the phone crop below md, the wide photo from md.
    const preloads = [...html.matchAll(/<link rel="preload" as="image"[^>]*>/g)].map((m) => m[0]);
    expect(preloads).toHaveLength(2);
    expect(preloads[0]).toMatch(/hero-hard-disks-mobile\.webp[^>]*media="\(max-width: 767px\)"/);
    expect(preloads[1]).toMatch(/hero-hard-disks\.webp[^>]*media="\(min-width: 768px\)"/);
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

// Artwork banners: the words are drawn in the image, so it is shown as it is.
describe("artwork banners", () => {
  const art: HeroSlide = {
    ...slide,
    artwork: true,
    image: "/brand/banners/hero-cctv.webp",
    imageMobile: "/brand/banners/hero-cctv-m.webp",
    subtitle: "Up to 30% off",
  };
  const side: HeroBanner = {
    title: "UPS & power",
    cta: { label: "Shop power", href: "/ups-power" },
    artwork: true,
    image: "/brand/banners/side-ups.webp",
  };

  it("slide: the image as it is, no shade, no text, no price tile, the whole slide a link", () => {
    const html = hero([{ ...art, from: 1180, eyebrow: "New" }]);
    expect(html).toContain("hero-cctv.webp");
    expect(html).not.toContain("hdd.png");
    expect(html).not.toContain("bg-surface-hero/");
    expect(html).not.toContain("data-backdrop");
    expect(html).not.toContain("Starting");
    expect(html).not.toContain(">New<");
    // The only visible content is the image: no text outside tags but the link's hidden name.
    expect(html.replace(/<span class="sr-only">[^<]*<\/span>/g, "").replace(/<[^>]*>/g, "")).toBe(
      "",
    );
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('href="/hard-disk-storage"');
    // Slot shapes: 16:9 on phones, 2:1 from md; the phone file for phones.
    expect(html).toContain("aspect-video md:aspect-2/1");
    expect(html).toMatch(/<source media="\(max-width: 767px\)" srcSet="[^"]*hero-cctv-m/);
  });

  it("slide: the accessible name (and the h1's text) is the title; the first is the eager LCP image", () => {
    const html = hero([art, { ...art, title: "Second" }]);
    const imgs = [...html.matchAll(/<img [^>]*>/g)].map((m) => m[0]);
    // The name is hidden text in the link (so the h1 has text), the image itself is decorative.
    expect(imgs[0]).toContain('alt=""');
    expect(html).toContain('<span class="sr-only">Hard disks for every recorder</span>');
    expect(imgs[0]).toContain('fetchPriority="high"');
    expect(imgs[0]).toContain('loading="eager"');
    expect(imgs[1]).toContain('loading="lazy"');
    expect(imgs[1]).not.toContain("fetchPriority");
    // The first slide's files are preloaded from the head (issue 1098): one per breakpoint, so
    // a browser fetches only the file its <picture> shows; the second slide is not preloaded.
    const preloads = [...html.matchAll(/<link rel="preload" as="image"[^>]*>/g)].map((m) => m[0]);
    expect(preloads).toHaveLength(2);
    expect(preloads[0]).toMatch(
      /fetchPriority="high" imageSrcSet="[^"]*hero-cctv-m\.webp[^"]*" imageSizes="100vw" media="\(max-width: 767px\)"/,
    );
    expect(preloads[1]).toMatch(
      /imageSrcSet="[^"]*hero-cctv\.webp[^"]*"[^>]*media="\(min-width: 768px\)"/,
    );
    // The first slide keeps the page's h1, the others h2.
    expect(html.replace(/^(<link [^>]*>)+/, "")).toMatch(/^<h1><a /);
    expect(html).toContain("<h2><a ");
  });

  it("the focus ring is drawn inside the link, not outside the overflow-hidden wrappers", () => {
    for (const html of [hero([art]), banners([side])]) {
      const link = html.match(/<a [^>]*data-artwork[^>]*>/)![0];
      expect(link).toContain("focus-visible:-outline-offset-4");
      expect(link).toContain("focus-visible:outline-focus-ring");
      expect(link).not.toMatch(/focus-visible:outline-offset-2/);
    }
  });

  it("artwork slides without side banners fill the row; with them the row is a grid of the shapes", async () => {
    const { Hero } = await import("../src/components/home/Hero.tsx");
    const render = (b: HeroBanner[], slides = [art]) =>
      renderToStaticMarkup(createElement(Hero, { slides, banners: b, labels }));
    const alone = render([]);
    expect(alone).toContain("lg:flex-1");
    expect(alone).not.toContain("lg:grid-cols");
    expect(render([side, side])).toContain("lg:grid-cols-[minmax(0,1fr)_calc((100%_-_3rem)/4.2)]");
    expect(render([side, side], [art, art])).toContain("calc((100%_+_3.5rem)/4.2)");
    // The tab bar sits under artwork slides (never over them); over a normal slide as before.
    const tabs = (html: string) => html.match(/<div role="tablist"[^>]*>/)![0];
    expect(tabs(render([side, side], [art, art]))).not.toContain("absolute");
    // The panels are as tall as their slide (not h-full), so the bar sits right under the image.
    const panels = (html: string) =>
      [...html.matchAll(/<div id="[^"]*-panel-\d"[^>]*>/g)].map((m) => m[0]);
    for (const p of panels(render([side, side], [art, art]))) expect(p).not.toContain("h-full");
    for (const p of panels(render([], [slide, slide]))) expect(p).toContain("h-full");
    expect(tabs(render([], [slide, slide]))).toContain("absolute inset-x-0 bottom-0");
    // Not artwork: the old flex row, untouched.
    const plain = render([{ title: "UPS", cta: { label: "Shop", href: "/ups" } }], [slide]);
    expect(plain).toContain("lg:flex-51");
    expect(plain).not.toContain("lg:grid-cols");
  });

  it("a slide without the flag, or an artwork flag without an image, is a normal slide", () => {
    expect(hero([{ ...slide, image: "/brand/banners/x.webp" }])).toContain("data-backdrop");
    const html = hero([{ ...slide, artwork: true }]);
    expect(html).toContain("hdd.png");
    expect(html).not.toContain("data-artwork");
  });

  it("side banner: the image as it is in a 5:4 slot, no text, the whole banner a link", () => {
    const html = banners([side, { ...side, cta: { label: "Shop", href: "/x" }, artwork: false }]);
    const first = html.slice(0, html.indexOf("</li>"));
    expect(first).toContain("side-ups.webp");
    expect(first).toContain("aspect-5/4");
    expect(first).toContain('<span class="sr-only">UPS &amp; power</span>');
    expect(first).not.toContain("bg-surface-hero/");
    // No visible text: the only text is the link's hidden name.
    expect(first.replace(/<span class="sr-only">[^<]*<\/span>/, "").replace(/<[^>]*>/g, "")).toBe(
      "",
    );
    // The other, not artwork, banner keeps its shade and text.
    expect(html.slice(html.indexOf("</li>"))).toContain("text-h2");
  });

  it("hero C: the artwork instead of the story card, next to the side banners", () => {
    const html = renderToStaticMarkup(
      createElement(HeroC, { slides: [art], banners: [side], labels }),
    );
    expect(html).toContain("hero-cctv.webp");
    expect(html).toContain("side-ups.webp");
    expect(html).not.toContain("Shop hard disks</a>");
    expect(html.replace(/<span class="sr-only">[^<]*<\/span>/g, "").replace(/<[^>]*>/g, "")).toBe(
      "",
    );
  });

  it("/bn shows the Bangla files, each falling back to its English file", () => {
    const files = {
      image: "/brand/banners/a.webp",
      imageMobile: "/brand/banners/a-m.webp",
      imageBn: "/brand/banners/a-bn.webp",
    };
    expect(localisedImages(files, "en")).toEqual({
      image: "/brand/banners/a.webp",
      imageMobile: "/brand/banners/a-m.webp",
    });
    expect(localisedImages(files, "bn")).toEqual({
      image: "/brand/banners/a-bn.webp",
      imageMobile: "/brand/banners/a-m.webp",
    });
    expect(
      localisedImages({ ...files, imageMobileBn: "/brand/banners/a-m-bn.webp" }, "bn").imageMobile,
    ).toBe("/brand/banners/a-m-bn.webp");
    expect(localisedImages({ image: files.image }, "bn")).toEqual({
      image: files.image,
      imageMobile: undefined,
    });
  });
});

// Artwork is shown as it is: it has no shade and no text over it, so there is no contrast to
// test here. The text drawn into the image is the artwork's job (WCAG 4.5:1 is checked when the
// file is made), and the link's name is in the alt text (above).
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
