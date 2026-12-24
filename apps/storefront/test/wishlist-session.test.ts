// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

// The session ended, but the browser still says "signed in" (the readable flag cookie stayed).
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, has: () => false }),
}));
vi.mock("../src/lib/actions/wishlist.ts", () => ({
  addToWishlist: async () => ({ error: "signin" }),
  removeFromWishlist: async () => ({ error: "signin" }),
}));

const { GET } = await import("../src/app/api/wishlist/route.ts");
const { toggleWishlist } = await import("../src/lib/wishlist-store.ts");

describe("the wishlist after the session ended", () => {
  beforeEach(() => {
    localStorage.clear();
    document.cookie = "tn_signed_in=1; Path=/";
  });

  it("the list is not answered as an empty one", async () => {
    expect((await GET()).status).toBe(401);
  });

  it("a saved heart asks to sign in: the account still has the product", async () => {
    expect(await toggleWishlist("variant_1", true)).toBe("signin");
    expect(document.cookie).not.toContain("tn_signed_in");
  });

  it("a new heart is kept in this browser", async () => {
    expect(await toggleWishlist("variant_2", false)).toBe("added");
    expect(JSON.stringify({ ...localStorage })).toContain("variant_2");
  });
});
