import { describe, expect, it } from "vitest";
import { safeOgImage, seoOverrides, socialMetadata } from "../src/lib/seo-metadata.ts";

describe("safeOgImage (issue 852)", () => {
  it("accepts site-relative paths and https URLs", () => {
    expect(safeOgImage("/media/cam.webp")).toBe("/media/cam.webp");
    expect(safeOgImage("  https://cdn.example.test/img.jpg  ")).toBe(
      "https://cdn.example.test/img.jpg",
    );
  });

  it("rejects unsafe protocols, protocol-relative URLs, and blanks", () => {
    for (const bad of [
      "",
      "   ",
      null,
      undefined,
      42,
      "//evil.example.test/a.png",
      "/\\evil.example.test/a.png",
      "http://insecure.example.test/a.png",
      "javascript:alert(1)",
      "data:image/png;base64,abc",
      "relative/path.png",
    ]) {
      expect(safeOgImage(bad), String(bad)).toBeUndefined();
    }
  });
});

describe("seoOverrides (issue 852)", () => {
  it("reads seo_title, seo_description, and og_image from Medusa metadata", () => {
    const meta = {
      seo_title: "  Custom Title  ",
      seo_description: "Custom description",
      og_image: "/media/og.webp",
    };
    expect(seoOverrides(meta, "en")).toEqual({
      title: "Custom Title",
      description: "Custom description",
      ogImage: "/media/og.webp",
    });
    // Non-localized (products): falls back to English seo_title/seo_description when _bn is absent.
    expect(seoOverrides(meta, "bn")).toEqual({
      title: "Custom Title",
      description: "Custom description",
      ogImage: "/media/og.webp",
    });
  });

  it("never leaks English seo_title/seo_description onto /bn when localizeText is true", () => {
    const meta = {
      seo_title: "EN Title",
      seo_description: "EN Desc",
      seo_title_bn: "বাংলা টাইটেল",
      og_image: "https://cdn.example.test/cat.webp",
    };
    expect(seoOverrides(meta, "en", { localizeText: true })).toEqual({
      title: "EN Title",
      description: "EN Desc",
      ogImage: "https://cdn.example.test/cat.webp",
    });
    expect(seoOverrides(meta, "bn", { localizeText: true })).toEqual({
      title: "বাংলা টাইটেল",
      ogImage: "https://cdn.example.test/cat.webp",
    });
  });

  it("ignores overrides that are too long instead of cutting them", () => {
    expect(
      seoOverrides({ seo_title: "x".repeat(121), seo_description: "y".repeat(321) }, "en"),
    ).toEqual({});
    expect(
      seoOverrides({ seo_title: "x".repeat(120), seo_description: "y".repeat(320) }, "en"),
    ).toEqual({ title: "x".repeat(120), description: "y".repeat(320) });
    // Counted as a reader sees it, like the admin: 120 Bangla characters are more code units.
    const bn = "ক্যা".repeat(120);
    expect(seoOverrides({ seo_title_bn: bn }, "bn")).toEqual({ title: bn });
    expect(seoOverrides({ seo_title_bn: bn + "ক" }, "bn")).toEqual({});
  });

  it("drops invalid og_image and handles null/empty metadata", () => {
    expect(seoOverrides({ og_image: "//evil.test/x.png" }, "en")).toEqual({});
    expect(seoOverrides(null, "en")).toEqual({});
  });
});

describe("socialMetadata (issue 852)", () => {
  it("builds OG and Twitter summary_large_image from one input when an image is present", () => {
    const meta = socialMetadata({
      title: "Hikvision 4MP Camera",
      description: "Buy at the best price.",
      url: "https://shop.test/hikvision-4mp",
      image: "/media/cam.webp",
      siteName: "Shop",
      locale: "en",
    });
    expect(meta).toEqual({
      openGraph: {
        type: "website",
        siteName: "Shop",
        title: "Hikvision 4MP Camera",
        description: "Buy at the best price.",
        url: "https://shop.test/hikvision-4mp",
        images: ["/media/cam.webp"],
      },
      twitter: {
        card: "summary_large_image",
        title: "Hikvision 4MP Camera",
        description: "Buy at the best price.",
        images: ["/media/cam.webp"],
      },
    });
  });

  it("uses the site's default Open Graph image when the page has no valid image", () => {
    // A page-level openGraph without images would drop the inherited opengraph-image (issue 852).
    const meta = socialMetadata({
      title: "Privacy Policy",
      description: "How we handle your data.",
      url: "https://shop.test/bn/privacy",
      image: "javascript:alert(1)",
      locale: "bn",
    });
    expect(meta).toEqual({
      openGraph: {
        type: "website",
        title: "Privacy Policy",
        description: "How we handle your data.",
        url: "https://shop.test/bn/privacy",
        images: ["/bn/opengraph-image"],
      },
      twitter: {
        card: "summary_large_image",
        title: "Privacy Policy",
        description: "How we handle your data.",
        images: ["/bn/opengraph-image"],
      },
    });
  });
});
