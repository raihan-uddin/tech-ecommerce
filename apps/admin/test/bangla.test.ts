import { describe, expect, it } from "vitest";
import {
  BANGLA_MAX,
  banglaChanges,
  banglaErrors,
  banglaOf,
  canCopyEnglish,
  contentPath,
  copyEnglish,
  type Bangla,
} from "../src/lib/bangla.ts";
import type { Product } from "../src/lib/product.ts";

const product: Product = {
  id: "prod_01JG3Z8Q4W5E6R7T8Y9W0V1A2P",
  title: "Dome Camera 4MP",
  handle: "dome-camera-4mp",
  status: "draft",
  description: "A 4 MP dome camera.",
  thumbnail: null,
  updated_at: "2026-12-30T10:00:00.000Z",
  metadata: { title_bn: "ডোম ক্যামেরা 4MP", summary_bn: 3, warranty: 12 },
};
const empty: Bangla = { title_bn: "", description_bn: "", summary_bn: "" };

describe("banglaOf", () => {
  it("reads the three keys from metadata, text only", () => {
    expect(banglaOf(product)).toEqual({
      title_bn: "ডোম ক্যামেরা 4MP",
      description_bn: "",
      summary_bn: "",
    });
    expect(banglaOf({ ...product, metadata: null })).toEqual(empty);
  });
});

describe("banglaChanges", () => {
  it("sends only what changed, trimmed, and empty to clear", () => {
    const saved = { ...empty, title_bn: "নাম" };
    expect(banglaChanges(saved, saved)).toEqual({});
    expect(banglaChanges(saved, { ...saved, title_bn: "নাম " })).toEqual({});
    expect(banglaChanges(saved, { ...saved, summary_bn: " সংক্ষেপ\n" })).toEqual({
      summary_bn: "সংক্ষেপ",
    });
    expect(banglaChanges(saved, { ...saved, title_bn: "" })).toEqual({ title_bn: "" });
  });
});

describe("banglaErrors", () => {
  it("refuses a text over the shared limit, counted in characters", () => {
    expect(banglaErrors(empty)).toEqual({});
    // Bangla letters with signs count as one character each, as the shop counts them.
    expect(banglaErrors({ ...empty, title_bn: "ক".repeat(BANGLA_MAX.title_bn) })).toEqual({});
    expect(banglaErrors({ ...empty, title_bn: "ক".repeat(BANGLA_MAX.title_bn + 1) })).toEqual({
      title_bn: "too_long",
    });
    expect(
      banglaErrors({ ...empty, summary_bn: "ক".repeat(BANGLA_MAX.summary_bn + 1) }).summary_bn,
    ).toBe("too_long");
  });
});

describe("copyEnglish", () => {
  it("fills only the empty name and description with the English text", () => {
    expect(copyEnglish(empty, product)).toEqual({
      title_bn: "Dome Camera 4MP",
      description_bn: "A 4 MP dome camera.",
      summary_bn: "",
    });
    const typed = { ...empty, title_bn: "নাম" };
    expect(copyEnglish(typed, product).title_bn).toBe("নাম");
    expect(canCopyEnglish(typed, product)).toBe(true);
    expect(canCopyEnglish(copyEnglish(typed, product), product)).toBe(false);
    expect(canCopyEnglish(empty, { title: "", description: null })).toBe(false);
  });
});

describe("contentPath", () => {
  it("is the product's content route", () => {
    expect(contentPath(product.id)).toBe(`/admin/products/${product.id}/content`);
  });
});

describe("banglaErrors on trimmed text", () => {
  it("does not count the spaces the API trims away", () => {
    expect(banglaErrors({ ...empty, title_bn: ` ${"ক".repeat(BANGLA_MAX.title_bn)}  ` })).toEqual(
      {},
    );
  });
});
