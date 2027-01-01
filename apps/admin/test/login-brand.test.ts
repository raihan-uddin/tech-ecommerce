import { describe, expect, it } from "vitest";
import { loadLoginBrand, parseLoginBrand } from "../src/lib/login-brand.ts";

// Issue 2369: the shop on the sign-in page.
describe("parseLoginBrand", () => {
  const answer = {
    name: " Test Shop ",
    logo_url: "https://shop.example/brand/logo-a.svg",
    logo_dark_url: "https://shop.example/brand/logo-a-dark.svg",
    password_min_length: 12,
  };

  it("takes the name and the logo for the page's appearance", () => {
    expect(parseLoginBrand(answer)).toEqual({
      name: "Test Shop",
      logoUrl: "https://shop.example/brand/logo-a.svg",
    });
    expect(parseLoginBrand(answer, true)?.logoUrl).toBe(
      "https://shop.example/brand/logo-a-dark.svg",
    );
    // No dark logo: the plain one.
    expect(parseLoginBrand({ ...answer, logo_dark_url: null }, true)?.logoUrl).toBe(
      answer.logo_url,
    );
  });

  it("keeps only web addresses and a short name", () => {
    expect(parseLoginBrand({ name: "x".repeat(200), logo_url: "javascript:alert(1)" })).toEqual({
      name: "x".repeat(80),
      logoUrl: null,
    });
    expect(parseLoginBrand({ name: null, logo_url: "data:image/svg+xml,<svg/>" })).toBeNull();
    expect(parseLoginBrand({ name: "  ", logo_url: "not a url" })).toBeNull();
    expect(parseLoginBrand(null)).toBeNull();
    expect(parseLoginBrand("Test Shop")).toBeNull();
  });
});

describe("loadLoginBrand", () => {
  it("asks the public route, without a token", async () => {
    let seen: { url: string; init: RequestInit } | null = null;
    const brand = await loadLoginBrand(async (url, init) => {
      seen = { url, init };
      return Response.json({ name: "Test Shop", logo_url: null });
    }, "http://api.example");
    expect(brand).toEqual({ name: "Test Shop", logoUrl: null });
    expect(seen!.url).toBe("http://api.example/admin/login-brand");
    expect(new Headers(seen!.init.headers).has("authorization")).toBe(false);
  });

  it("gives nothing when the API fails or does not answer", async () => {
    const failing = async () => new Response("{}", { status: 500 });
    expect(await loadLoginBrand(failing, "http://api.example")).toBeNull();
    const down = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await loadLoginBrand(down, "http://api.example")).toBeNull();
    const notJson = async () => new Response("<html>", { status: 200 });
    expect(await loadLoginBrand(notJson, "http://api.example")).toBeNull();
  });
});
