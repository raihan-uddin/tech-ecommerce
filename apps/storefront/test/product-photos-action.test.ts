import { describe, expect, it, vi } from "vitest";

// Quick view photos (issue 849): a backend error must never throw into the listing page's error
// boundary. The action answers an empty list and the dialog keeps the card's own photo.

const getProduct = vi.fn();
vi.mock("../src/lib/data/products.ts", () => ({ getProduct: (h: string) => getProduct(h) }));
vi.mock("../src/lib/catalog/product-detail.ts", () => ({
  toProductDetail: (record: { quantity?: number; brand?: { name: string }; sku?: string }) => ({
    images: ["/a.jpg", "/b.jpg"],
    ...(typeof record?.quantity === "number" ? { quantity: record.quantity } : {}),
    brand: record?.brand ?? null,
    sku: record?.sku ?? null,
  }),
}));

const { productPhotos } = await import("../src/lib/actions/product.ts");

describe("productPhotos", () => {
  it("returns the product page's photos", async () => {
    getProduct.mockResolvedValueOnce({ handle: "cam" });
    await expect(productPhotos("cam")).resolves.toEqual({ images: ["/a.jpg", "/b.jpg"] });
  });

  it("returns the low-stock cap with the photos (issue 1049)", async () => {
    getProduct.mockResolvedValueOnce({ quantity: 2 });
    await expect(productPhotos("cam")).resolves.toEqual({
      images: ["/a.jpg", "/b.jpg"],
      max: 2,
    });
  });

  it("returns the brand name and the SKU for the chip and the SKU line (F-11)", async () => {
    getProduct.mockResolvedValueOnce({ brand: { name: "Acme" }, sku: "SKU-1" });
    await expect(productPhotos("cam")).resolves.toEqual({
      images: ["/a.jpg", "/b.jpg"],
      brand: "Acme",
      sku: "SKU-1",
    });
  });

  it("returns an empty list when the backend fails", async () => {
    getProduct.mockRejectedValueOnce(new Error("HTTP 502"));
    await expect(productPhotos("cam")).resolves.toEqual({ images: [] });
  });

  it("returns an empty list for an unknown product or a bad handle", async () => {
    getProduct.mockResolvedValueOnce(null);
    await expect(productPhotos("gone")).resolves.toEqual({ images: [] });
    await expect(productPhotos("")).resolves.toEqual({ images: [] });
    await expect(productPhotos("x".repeat(201))).resolves.toEqual({ images: [] });
  });
});
