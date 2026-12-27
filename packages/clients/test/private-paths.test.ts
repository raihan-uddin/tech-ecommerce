import { describe, expect, it } from "vitest";
import { isPrivatePage, maskAddress } from "../src/private-paths.ts";

const CODE = "C".repeat(22);

describe("private addresses", () => {
  it("pages: any locale, with or without a trailing slash", () => {
    for (const page of [
      "/account/reset-password",
      "/account/confirm-email",
      "/account/add-email",
      "/email-preferences",
      `/b/${CODE}`,
    ]) {
      for (const path of [page, `/bn${page}`, `${page}/`]) expect(isPrivatePage(path)).toBe(true);
    }
    for (const path of ["/", "/b", "/brand/b", `/x/y/b/${CODE}`, `/b/${CODE}/x`, null]) {
      expect(isPrivatePage(path)).toBe(false);
    }
  });

  it.each([
    [`/store/builder/cctv/share/${CODE}`, "/store/builder/cctv/share/…"],
    [`/store/builder/share/${CODE}`, "/store/builder/share/…"],
    [`/store/builder/cctv/share/${CODE}?locale=bn`, "/store/builder/cctv/share/…?…"],
    ["/store/carts/cart_1/line-items", "/store/carts/…/line-items"],
    ["/STORE/carts/cart_1", "/STORE/carts/…"],
    [`https://shop.test/bn/b/${CODE}`, "https://shop.test/bn/b/…"],
    [`/b/${CODE}`, "/b/…"],
    ["/app/invite?token=x", "/app/invite?…"],
    [
      "https://admin.test/app/reset-password?token=x&email=y",
      "https://admin.test/app/reset-password?…",
    ],
    ["/auth/customer/google/callback?code=x&state=y", "/auth/customer/google/callback?…"],
    ["/store/builder/cctv/share", "/store/builder/cctv/share"],
    ["/admin/orders/order_1", "/admin/orders/order_1"],
    ["/store/carts", "/store/carts"],
  ])("log: %s", (address, logged) => expect(maskAddress(address)).toBe(logged));
});
