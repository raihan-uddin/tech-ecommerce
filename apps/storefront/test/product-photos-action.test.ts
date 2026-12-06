import { describe, expect, it, vi } from "vitest";

// Quick view photos (issue 849): a backend error must never throw into the listing page's error
// boundary. The action answers an empty list and the dialog keeps the card's own photo.

const getProduct = vi.fn();
vi.mock("../src/lib/data/products.ts", () => ({ getProduct: (h: string) => getProduct(h) }));
vi.mock("../src/lib/catalog/product-detail.ts", () => ({
  toProductDetail: () => ({ images: ["/a.jpg", "/b.jpg"] }),
}));

const { productPhotos } = await import("../src/lib/actions/product.ts");

describe("productPhotos", () => {
  it("returns the product page's photos", async () => {
    getProduct.mockResolvedValueOnce({ handle: "cam" });
    await expect(productPhotos("cam")).resolves.toEqual(["/a.jpg", "/b.jpg"]);
  });

  it("returns an empty list when the backend fails", async () => {
    getProduct.mockRejectedValueOnce(new Error("HTTP 502"));
    await expect(productPhotos("cam")).resolves.toEqual([]);
  });

  it("returns an empty list for an unknown product or a bad handle", async () => {
    getProduct.mockResolvedValueOnce(null);
    await expect(productPhotos("gone")).resolves.toEqual([]);
    await expect(productPhotos("")).resolves.toEqual([]);
    await expect(productPhotos("x".repeat(201))).resolves.toEqual([]);
  });
});
