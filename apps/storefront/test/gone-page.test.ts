import { describe, expect, it } from "vitest";
import { gonePageHtml, isBanglaPath } from "../src/lib/gone-page.ts";

describe("gonePageHtml (issue 517)", () => {
  it("is English with links to the home page and search, and says noindex", () => {
    const html = gonePageHtml("/old-cam", "Sample Shop");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).toContain("<title>This page has been removed | Sample Shop</title>");
    expect(html).toContain('<a href="/">Go to the home page</a>');
    expect(html).toContain('<a href="/search">Search the shop</a>');
  });

  it("is Bangla under /bn, with /bn links", () => {
    const html = gonePageHtml("/bn/old-cam", "Sample Shop");
    expect(html).toContain('<html lang="bn">');
    expect(html).toContain('<a href="/bn">হোম পেজে যান</a>');
    expect(html).toContain('<a href="/bn/search">শপে খুঁজুন</a>');
    expect(isBanglaPath("/bn")).toBe(true);
    expect(isBanglaPath("/bnx")).toBe(false);
    expect(isBanglaPath("/shop/bn")).toBe(false);
  });

  it("escapes the shop name", () => {
    const html = gonePageHtml("/x", '<img src=x onerror="a">');
    expect(html).not.toContain("<img");
    expect(html).toContain("&#60;img");
  });
});
