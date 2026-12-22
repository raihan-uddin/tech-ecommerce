import { describe, expect, it, vi } from "vitest";
import { moveToWishlist } from "../src/lib/cart-wishlist.ts";

// Issue 912: "Move to wishlist" saves the product first, and takes the line out of the cart only
// when it is safely on the list.
describe("moveToWishlist", () => {
  const removed = { status: "idle" as const };

  it("saves, then removes the line", async () => {
    const order: string[] = [];
    const out = await moveToWishlist({
      save: async () => (order.push("save"), "saved"),
      remove: async () => (order.push("remove"), removed),
    });
    expect(out).toEqual({ status: "moved" });
    expect(order).toEqual(["save", "remove"]);
  });

  it("keeps the line when the wishlist is full or fails", async () => {
    for (const result of ["full", "error"] as const) {
      const remove = vi.fn(async () => removed);
      expect(await moveToWishlist({ save: async () => result, remove })).toEqual({
        status: result,
      });
      expect(remove).not.toHaveBeenCalled();
    }
    const remove = vi.fn(async () => removed);
    const out = await moveToWishlist({
      save: async () => {
        throw new Error("offline");
      },
      remove,
    });
    expect(out).toEqual({ status: "error" });
    expect(remove).not.toHaveBeenCalled();
  });

  it("says the product is in both places when the line cannot be removed", async () => {
    expect(
      await moveToWishlist({
        save: async () => "saved",
        remove: async () => ({ status: "error" }),
      }),
    ).toEqual({ status: "kept" });
    expect(
      await moveToWishlist({
        save: async () => "saved",
        remove: async () => {
          throw new Error("down");
        },
      }),
    ).toEqual({ status: "kept" });
  });
});
