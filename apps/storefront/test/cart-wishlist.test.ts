import { describe, expect, it, vi } from "vitest";
import { moveMessage, moveToWishlist } from "../src/lib/cart-wishlist.ts";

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

// Issue 1555: each outcome has its own message; "kept" says the product is saved.
describe("moveMessage", () => {
  const labels = { full: "FULL", kept: "KEPT", error: "ERR" };

  it("names the outcome", () => {
    expect(moveMessage("full", labels)).toBe("FULL");
    expect(moveMessage("kept", labels)).toBe("KEPT");
    expect(moveMessage("error", labels)).toBe("ERR");
  });

  it("the kept text says it was saved but not removed from the cart, in both languages", async () => {
    const en = (await import("../messages/en.json", { with: { type: "json" } })).default;
    const bn = (await import("../messages/bn.json", { with: { type: "json" } })).default;
    expect(en.cart.movedToWishlistKept).toBe(
      "Saved to your wishlist, but we couldn't remove it from your cart.",
    );
    expect(bn.cart.movedToWishlistKept).toMatch(/উইশলিস্টে/);
    expect(bn.cart.movedToWishlistKept).not.toBe(bn.cart.wishlistError);
  });
});
