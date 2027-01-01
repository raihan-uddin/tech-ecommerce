import { describe, expect, it } from "vitest";
import { allowedRoute } from "../src/lib/admin-api.ts";
import {
  appendBody,
  maxBytesOf,
  move,
  needsPhoto,
  orderBody,
  photoProblem,
  photosOf,
  PHOTO_MAX_BYTES,
  sameOrder,
  uploadFailure,
  type PhotoProduct,
} from "../src/lib/photos.ts";

const base: PhotoProduct = {
  id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B",
  updated_at: "2026-12-30T10:00:00.000Z",
  thumbnail: "https://media.shop.example/b.png",
  images: [
    { id: "img_2", url: "https://media.shop.example/a.png", rank: 1 },
    { id: "img_1", url: "https://media.shop.example/b.png", rank: 0 },
  ],
};

describe("photosOf", () => {
  it("orders by rank", () => {
    expect(photosOf(base)).toEqual([
      { id: "img_1", url: "https://media.shop.example/b.png" },
      { id: "img_2", url: "https://media.shop.example/a.png" },
    ]);
  });

  it("shows a thumbnail that has no image row, and nothing without either", () => {
    expect(photosOf({ ...base, images: [] })).toEqual([{ url: base.thumbnail }]);
    expect(photosOf({ ...base, images: null, thumbnail: null })).toEqual([]);
  });
});

describe("photoProblem", () => {
  it("takes the five image types the API takes, up to 5 MB", () => {
    for (const type of ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]) {
      expect(photoProblem({ type, size: PHOTO_MAX_BYTES })).toBeNull();
    }
    expect(photoProblem({ type: "image/png", size: PHOTO_MAX_BYTES + 1 })).toBe("size");
  });

  it("refuses everything else before upload, also an unknown type", () => {
    for (const type of ["image/svg+xml", "image/heic", "application/pdf", "text/html", ""]) {
      expect(photoProblem({ type, size: 10 })).toBe("type");
    }
  });
});

describe("maxBytesOf", () => {
  it("takes the size from the API's own refusal only", () => {
    expect(maxBytesOf('{"code":"file_too_large","max_bytes":3145728}')).toBe(3145728);
    for (const other of ['{"error":"size"}', '{"code":"other","max_bytes":1}', "<html>", "null"]) {
      expect(maxBytesOf(other)).toBeNull();
    }
    expect(maxBytesOf('{"code":"file_too_large","max_bytes":"5"}')).toBeNull();
  });
});

describe("uploadFailure", () => {
  it("says why in the card's words", () => {
    expect(uploadFailure(0, true)).toBe("unavailable");
    expect(uploadFailure(400, true)).toBe("type");
    expect(uploadFailure(415, true)).toBe("type");
    expect(uploadFailure(413, true)).toBe("size");
    expect(uploadFailure(403, true)).toBe("forbidden");
    expect(uploadFailure(409, false)).toBe("conflict");
    expect(uploadFailure(409, false, "product_changed")).toBe("conflict");
    expect(uploadFailure(409, false, "photo_file_busy")).toBe("busy");
    expect(uploadFailure(409, false, "photo_deleted")).toBe("deleted");
    expect(uploadFailure(503, false)).toBe("unavailable");
    expect(uploadFailure(500, true)).toBe("error");
  });

  it("speaks of the file only when the upload itself failed", () => {
    // The file is stored; the product save refused the body: not the file's fault.
    expect(uploadFailure(400, false)).toBe("error");
    expect(uploadFailure(413, false)).toBe("error");
  });
});

describe("move", () => {
  it("moves one item and keeps the rest in order", () => {
    expect(move(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
    expect(move(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(move(["a", "b", "c"], 1, 0)).toEqual(["b", "a", "c"]);
  });

  it("changes nothing past either end", () => {
    expect(move(["a", "b"], 0, -1)).toEqual(["a", "b"]);
    expect(move(["a", "b"], 1, 2)).toEqual(["a", "b"]);
  });
});

describe("bodies", () => {
  it("an order sets the ranks by position and the first as the main photo", () => {
    const saved = photosOf(base);
    const photos = move(saved, 1, 0);
    expect(orderBody(photos, saved)).toEqual({
      images: [
        { id: "img_2", url: "https://media.shop.example/a.png" },
        { id: "img_1", url: "https://media.shop.example/b.png" },
      ],
      thumbnail: "https://media.shop.example/a.png",
    });
    expect(orderBody([], saved)).toEqual({ images: [], thumbnail: null });
  });

  it("keeps the thumbnail (the importer's smaller copy) while the first photo stays", () => {
    const three: PhotoProduct = {
      ...base,
      thumbnail: "https://media.shop.example/b-400.png",
      images: [...base.images!, { id: "img_3", url: "https://media.shop.example/c.png", rank: 2 }],
    };
    const saved = photosOf(three);
    // Photo 3 removed, or photos 2 and 3 swapped: no thumbnail sent.
    expect(orderBody(saved.slice(0, 2), saved)).toEqual({ images: saved.slice(0, 2) });
    expect(orderBody(move(saved, 2, 1), saved)).not.toHaveProperty("thumbnail");
    // The first photo changed: it becomes the thumbnail.
    expect(orderBody(saved.slice(1), saved).thumbnail).toBe("https://media.shop.example/a.png");
  });

  it("a new photo goes last and leaves the main photo alone", () => {
    expect(appendBody(base, "https://media.shop.example/c.png")).toEqual({
      images: [
        { id: "img_1", url: "https://media.shop.example/b.png" },
        { id: "img_2", url: "https://media.shop.example/a.png" },
        { url: "https://media.shop.example/c.png" },
      ],
    });
  });

  it("the first photo of a product without one becomes its main photo", () => {
    expect(appendBody({ ...base, images: [], thumbnail: null }, "https://m.example/c.png")).toEqual(
      { images: [{ url: "https://m.example/c.png" }], thumbnail: "https://m.example/c.png" },
    );
  });

  it("sameOrder compares urls and ids in order", () => {
    const photos = photosOf(base);
    expect(sameOrder(photos, [...photos])).toBe(true);
    expect(sameOrder(photos, move(photos, 0, 1))).toBe(false);
    expect(sameOrder(photos, photos.slice(1))).toBe(false);
  });
});

describe("needsPhoto", () => {
  it("is the product's own flag only", () => {
    expect(needsPhoto({ ...base, metadata: { needs_photo: true } })).toBe(true);
    expect(needsPhoto({ ...base, metadata: { needs_photo: "true" } })).toBe(false);
    expect(needsPhoto(base)).toBe(false);
  });
});

describe("the pass-through takes exactly the photo routes", () => {
  const id = "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2B";
  it("upload (multipart), library, attach and the photo flag", () => {
    expect(allowedRoute("POST", "/admin/uploads")?.multipart).toBe(true);
    expect(allowedRoute("GET", "/admin/media")).not.toBeNull();
    expect(allowedRoute("GET", "/admin/media/med_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")).not.toBeNull();
    expect(allowedRoute("POST", "/admin/media/attach")).not.toBeNull();
    expect(allowedRoute("POST", `/admin/products/${id}/details`)).not.toBeNull();
  });

  it("nothing that deletes or changes the library itself", () => {
    expect(allowedRoute("POST", "/admin/media")).toBeNull();
    expect(allowedRoute("POST", "/admin/media/med_01JG3Z8Q4W5E6R7T8Y9W0V1A2B")).toBeNull();
    expect(allowedRoute("DELETE", "/admin/uploads/file_1")).toBeNull();
    expect(allowedRoute("POST", "/admin/uploads/presigned-urls")).toBeNull();
    expect(allowedRoute("POST", `/admin/products/${id}/images/batch`)).toBeNull();
  });
});
