import { describe, expect, it } from "vitest";
import {
  altText,
  objectKey,
  photoSources,
  productsWithPhotos,
  sourceHash,
  uploadMissing,
  widthsFor,
  type Manifest,
  type ObjectStore,
} from "../src/media.ts";
import type { MergedProduct } from "../src/merge.ts";

const product = (erp_id: number, over: Partial<MergedProduct> = {}): MergedProduct =>
  ({
    erp_id,
    status: "published",
    name: "HIKVISION 2MP CAMERA",
    brand: { name: "Hikvision", handle: "hikvision", source: "research" },
    model_number: "DS-2CE16D0T-ITF",
    photo: { local: `data/x/web/${erp_id}.png`, manufacturer_url: null, erp_image: null },
    ...over,
  }) as MergedProduct;

describe("names and sizes", () => {
  it("never upscales and never repeats a width", () => {
    expect(widthsFor(2000)).toEqual([400, 800, 1200]);
    expect(widthsFor(1000)).toEqual([400, 800, 1000]);
    expect(widthsFor(300)).toEqual([300]);
  });

  it("keys are readable, deterministic and change with the source photo", () => {
    const a = sourceHash(new Uint8Array([1, 2, 3]));
    const b = sourceHash(new Uint8Array([1, 2, 4]));
    expect(a).toBe(sourceHash(new Uint8Array([1, 2, 3])));
    expect(objectKey("hikvision-ds-2ce16d0t-itf", 1, a, 800, "webp")).toBe(
      `products/hikvision-ds-2ce16d0t-itf-1-${a.slice(0, 8)}-800.webp`,
    );
    expect(objectKey("h", 1, a, 800, "webp")).not.toBe(objectKey("h", 1, b, 800, "webp"));
  });

  it("alt text is brand + model + category, else the name", () => {
    expect(altText(product(1), "HD Analog Camera")).toBe(
      "Hikvision DS-2CE16D0T-ITF HD Analog Camera",
    );
    expect(altText(product(1, { brand: null, model_number: null }), "Other")).toBe(
      "HIKVISION 2MP CAMERA",
    );
  });

  it("takes every loaded product with an own photo, never excluded ones", () => {
    const list = productsWithPhotos([
      product(3),
      product(1, { status: "draft" }),
      product(2, { status: "excluded" }),
      product(4, { photo: { local: null, manufacturer_url: "https://x/a.png", erp_image: null } }),
    ]);
    expect(list.map((p) => p.erp_id)).toEqual([1, 3]);
  });
});

describe("several photos per product", () => {
  it("main photo first, then -2, -3… in number order, whatever the extension", () => {
    const files = [
      "12-10.jpg",
      "12-3.webp",
      "12.png",
      "12-2.jpg",
      "1.png",
      "112-2.png",
      "12-b.png",
    ];
    expect(photoSources("data/x/web/12.png", files)).toEqual([
      "data/x/web/12.png",
      "data/x/web/12-2.jpg",
      "data/x/web/12-3.webp",
      "data/x/web/12-10.jpg",
    ]);
  });

  it("a product with one photo keeps one; -0 and -1 are not extra angles", () => {
    expect(photoSources("data/x/web/7.jpg", ["7.jpg", "7-0.jpg", "7-1.jpg", "70-2.jpg"])).toEqual([
      "data/x/web/7.jpg",
    ]);
  });
});

describe("upload", () => {
  const manifest: Manifest = {
    products: [
      {
        erp_id: 1,
        external_id: "1",
        handle: "h",
        images: [
          {
            rank: 1,
            alt: "A",
            source: "web/1.png",
            source_hash: "0123456789abcdef",
            url_key: "products/h-1-01234567-800.jpg",
            thumbnail_key: "products/h-1-01234567-400.jpg",
            files: [
              { key: "products/h-1-01234567-400.jpg", format: "jpg", width: 400, height: 300 },
              { key: "products/h-1-01234567-400.webp", format: "webp", width: 400, height: 300 },
            ],
          },
        ],
      },
    ],
  };
  const fakeStore = () => {
    const bucket = new Map<string, string>();
    const store: ObjectStore = {
      list: async (prefix) => new Set([...bucket.keys()].filter((k) => k.startsWith(prefix))),
      put: async (key, _body, type) => void bucket.set(key, type),
    };
    return { bucket, store };
  };
  const read = () => new Uint8Array([1]);

  it("dry run uploads nothing; a real run sends what is missing; a re-run sends nothing", async () => {
    const { bucket, store } = fakeStore();
    bucket.set("products/h-1-01234567-400.jpg", "image/jpeg");
    const dry = await uploadMissing(manifest, store, read, true);
    expect(dry.uploaded.map((f) => f.key)).toEqual(["products/h-1-01234567-400.webp"]);
    expect(bucket.size).toBe(1);
    const real = await uploadMissing(manifest, store, read, false);
    expect(real.uploaded).toHaveLength(1);
    expect(bucket.get("products/h-1-01234567-400.webp")).toBe("image/webp");
    expect((await uploadMissing(manifest, store, read, false)).uploaded).toEqual([]);
  });
});
