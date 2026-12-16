import { logoUrl } from "../admin/login-brand/route";

describe("login brand logo (admin login page)", () => {
  it("the storefront's logo file for the theme's variant", () => {
    expect(logoUrl("https://shop.example", "A")).toBe("https://shop.example/brand/logo-a.svg");
    expect(logoUrl("https://shop.example/", "c")).toBe("https://shop.example/brand/logo-c.svg");
  });

  it("the dark-background version of the same variant", () => {
    expect(logoUrl("https://shop.example", "A", true)).toBe(
      "https://shop.example/brand/logo-a-dark.svg",
    );
    expect(logoUrl("https://shop.example", "../x", true)).toBe(
      "https://shop.example/brand/logo-a-dark.svg",
    );
    expect(logoUrl(undefined, "A", true)).toBeNull();
  });

  it("an unknown variant falls back to A; no storefront URL means no logo", () => {
    expect(logoUrl("https://shop.example", "../x")).toBe("https://shop.example/brand/logo-a.svg");
    expect(logoUrl(undefined, "A")).toBeNull();
    expect(logoUrl("not a url", "A")).toBeNull();
  });
});
