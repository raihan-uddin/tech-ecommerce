import type { BuildResult } from "@technova/clients/builder" with { "resolution-mode": "import" };
import type { StoredLine } from "../../quotation";
import {
  newShareCode,
  priceChanges,
  SHARE_CODE,
  shareFingerprint,
  shareLink,
  stockFlags,
} from "../share";

// Shared package links (issue 600): the code, the price changes since sharing and the parts that
// went out of stock, with what the package uses instead.

const line = (role: string, i: number, quantity: number, unit_price: number, mount?: string) =>
  ({
    role,
    variant_id: `variant_${i}`,
    product_id: `prod_${i}`,
    title: `Part ${i}`,
    quantity,
    unit_price,
    total: quantity * unit_price,
    ...(mount ? { mount } : {}),
  }) as StoredLine;

const part = (
  i: number,
  stock: "in" | "low" | "out" = "in",
  price: number | null = 100,
  available: number | null = null,
) => ({
  variant_id: `variant_${i}`,
  stock,
  price,
  available,
});

const noSwaps = (lines: StoredLine[]) =>
  ({ lines, swaps: [] }) as unknown as Pick<BuildResult, "lines" | "swaps">;

describe("share code", () => {
  it("is 128 random bits as 22 base64url characters, different every time", () => {
    const codes = new Set(Array.from({ length: 200 }, newShareCode));
    expect(codes.size).toBe(200);
    for (const c of codes) {
      expect(c).toMatch(SHARE_CODE);
      expect(Buffer.from(c, "base64url")).toHaveLength(16);
    }
  });

  it("refuses anything else", () => {
    for (const bad of ["", "abc", "x".repeat(23), "a/b".padEnd(22, "a"), "a.b".padEnd(22, "a")]) {
      expect(SHARE_CODE.test(bad)).toBe(false);
    }
  });

  it("the link is /b/{code}, under /bn in Bangla", () => {
    expect(shareLink("https://shop.test/", "en", "C".repeat(22))).toBe(
      `https://shop.test/b/${"C".repeat(22)}`,
    );
    expect(shareLink("https://shop.test", "bn", "C".repeat(22))).toBe(
      `https://shop.test/bn/b/${"C".repeat(22)}`,
    );
  });

  it("the fingerprint changes with a price, not with nothing", () => {
    const req = { answers: { place: "home" } };
    const a = shareFingerprint(req, [line("disk", 1, 1, 6300)], 6300);
    expect(shareFingerprint(req, [line("disk", 1, 1, 6300)], 6300)).toBe(a);
    expect(shareFingerprint(req, [line("disk", 1, 1, 6500)], 6500)).not.toBe(a);
  });
});

describe("price changes since sharing", () => {
  it("names each part whose unit price moved, from and to", () => {
    const shared = [line("camera", 1, 4, 3100), line("disk", 2, 1, 6300)];
    const now = [line("camera", 1, 4, 3100), line("disk", 2, 1, 6500)];
    expect(priceChanges(shared, now)).toEqual([
      { variant_id: "variant_2", title: "Part 2", from: 6300, to: 6500 },
    ]);
  });

  it("nothing when the prices are the same, and a swapped part is not a price change", () => {
    const shared = [line("camera", 1, 4, 3100), line("disk", 2, 1, 6300)];
    expect(priceChanges(shared, shared)).toEqual([]);
    expect(priceChanges(shared, [line("camera", 1, 4, 3100), line("disk", 3, 1, 7000)])).toEqual(
      [],
    );
  });
});

describe("stock flags", () => {
  const shared = [line("camera", 1, 2, 3100, "indoor"), line("disk", 2, 1, 6300)];

  it("none while every shared part can be sold", () => {
    expect(stockFlags(shared, noSwaps(shared), [part(1), part(2, "low")])).toEqual([]);
  });

  it("a part out of stock now, with the engine's swap and its reason", () => {
    const now = [line("camera", 1, 2, 3100, "indoor"), line("disk", 3, 1, 6900)];
    const result = {
      lines: now,
      swaps: [
        {
          role: "disk",
          from: { variant_id: "variant_2", title: "Part 2", price: 6300 },
          to: { variant_id: "variant_3", title: "Part 3", price: 6900 },
          reason: { en: "Out of stock", bn: "স্টকে নেই" },
        },
      ],
    } as unknown as Pick<BuildResult, "lines" | "swaps">;
    expect(stockFlags(shared, result, [part(1), part(2, "out"), part(3)])).toEqual([
      {
        variant_id: "variant_2",
        title: "Part 2",
        swap: {
          variant_id: "variant_3",
          title: "Part 3",
          price: 6900,
          reason: { en: "Out of stock", bn: "স্টকে নেই" },
        },
      },
    ]);
  });

  it("a part with fewer left than the package needs, which the engine swapped", () => {
    // Shared with 4 cameras; 2 are left now, so the engine swapped the model (issue 600 review).
    const four = [line("camera", 1, 4, 3100, "indoor"), line("disk", 2, 1, 6300)];
    const now = [line("camera", 5, 4, 3300, "indoor"), line("disk", 2, 1, 6300)];
    const reason = {
      en: "Part 1 (Only 2 left): replaced by Part 5.",
      bn: "Part 1 (মাত্র 2টি বাকি)",
    };
    const result = {
      lines: now,
      swaps: [
        {
          role: "camera",
          from: { variant_id: "variant_1", title: "Part 1", price: 3100 },
          to: { variant_id: "variant_5", title: "Part 5", price: 3300 },
          reason,
        },
      ],
    } as unknown as Pick<BuildResult, "lines" | "swaps">;
    const flag = {
      variant_id: "variant_1",
      title: "Part 1",
      swap: { variant_id: "variant_5", title: "Part 5", price: 3300, reason },
    };
    const catalogue = [part(1, "low", 100, 2), part(2), part(5)];
    expect(stockFlags(four, result, catalogue)).toEqual([flag]);
    // The same without an engine swap: today's part of that role and group.
    expect(stockFlags(four, noSwaps(now), catalogue)).toEqual([
      { ...flag, swap: { ...flag.swap, reason: null } },
    ]);
    // Enough left for the quantity: no flag.
    expect(stockFlags(four, noSwaps(four), [part(1, "low", 100, 4), part(2)])).toEqual([]);
  });

  it("without a swap: today's part of the same role and group; none when the role is gone", () => {
    const now = [line("camera", 4, 2, 3300, "indoor")];
    expect(stockFlags(shared, noSwaps(now), [part(2)])).toEqual([
      {
        variant_id: "variant_1",
        title: "Part 1",
        swap: { variant_id: "variant_4", title: "Part 4", price: 3300, reason: null },
      },
    ]);
    // A part no longer in the catalogue, or only on request, cannot be sold either.
    expect(stockFlags(shared, noSwaps([]), [part(1, "in", null)])).toEqual([
      { variant_id: "variant_1", title: "Part 1", swap: null },
      { variant_id: "variant_2", title: "Part 2", swap: null },
    ]);
  });
});
