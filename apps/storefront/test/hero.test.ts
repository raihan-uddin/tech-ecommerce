import { describe, expect, it, vi } from "vitest";
import { buyableHandles, heroPick, pickOrScan, slideLinkExists } from "../src/lib/catalog/hero.ts";
import type { CardProduct } from "../src/lib/catalog/products.ts";

// Home hero (issue 879): "Starting ৳X" and the product photo of a slide's category.
const card = (over: Partial<CardProduct>) =>
  ({
    id: "p",
    path: "/p",
    title: "P",
    image: "/p.webp",
    price: 1000,
    stock: "in_stock",
    specs: [],
    noindex: false,
    perMetre: false,
    ...over,
  }) as CardProduct;

describe("heroPick", () => {
  it("lowest price of buyable products; photo of the cheapest one that has a photo", () => {
    const pick = heroPick([
      card({ id: "a", price: 2500, image: "/a.webp" }),
      card({ id: "b", price: 1180, image: null }),
      card({ id: "c", price: 1400, image: "/c.webp" }),
    ]);
    expect(pick).toEqual({ from: 1180, photo: "/c.webp" });
  });

  it("ignores out of stock, call for price and per-metre prices", () => {
    const pick = heroPick([
      card({ price: 500, stock: "out_of_stock" }),
      card({ price: null }),
      card({ price: 20, perMetre: true }),
      card({ price: 3000, stock: null, image: "/x.webp" }),
    ]);
    expect(pick).toEqual({ from: 3000, photo: "/x.webp" });
  });

  it("no price and no photo when nothing qualifies", () => {
    expect(heroPick([])).toEqual({ from: null, photo: null });
    expect(heroPick([card({ stock: "out_of_stock", image: "/o.webp" })])).toEqual({
      from: null,
      photo: "/o.webp",
    });
  });

  it("no price when the scan stopped before the whole category (a lower price may be unread)", () => {
    expect(heroPick([card({ price: 900 })], false)).toEqual({ from: null, photo: "/p.webp" });
  });
});

describe("pickOrScan (issue 1582)", () => {
  const scanned = { from: 700, photo: "/scan.webp" };
  const run = async (indexed: Parameters<typeof pickOrScan>[0], products: number) => {
    const scan = vi.fn(async () => scanned);
    return {
      pick: await pickOrScan(indexed, "nvr", products, scan),
      scans: scan.mock.calls.length,
    };
  };

  it("uses the index's pick without a scan when it has a photo", async () => {
    const pick = { from: 500, photo: "/i.webp" };
    expect(await run(new Map([["nvr", pick]]), 3)).toEqual({ pick, scans: 0 });
  });

  it("scans when there is no index, the index is empty or it lacks this category", async () => {
    const other = { from: 1, photo: "/o.webp" };
    for (const indexed of [null, new Map(), new Map([["ups", other]])]) {
      expect(await run(indexed, 3)).toEqual({ pick: scanned, scans: 1 });
    }
  });

  it("photo outside the index's hits: the scan's photo, the index's price", async () => {
    expect(await run(new Map([["nvr", { from: 500, photo: null }]]), 40)).toEqual({
      pick: { from: 500, photo: "/scan.webp" },
      scans: 1,
    });
  });

  it("never scans a category without products", async () => {
    expect(await run(new Map(), 0)).toEqual({ pick: { from: null, photo: null }, scans: 0 });
  });
});

describe("slideLinkExists", () => {
  const paths = { contact: "/contact", "how-to-buy": "/how-to-buy" };
  it("a content page needs its text; other routes always exist", () => {
    expect(slideLinkExists("/how-to-buy", paths, () => false)).toBe(false);
    expect(slideLinkExists("/how-to-buy", paths, (slug) => slug === "how-to-buy")).toBe(true);
    expect(slideLinkExists("/cart", paths, () => false)).toBe(true);
  });
});

// A hero slide linked to a product (issue 330) shows only while a shopper can buy it.
describe("buyableHandles", () => {
  it("keeps in-stock, low and unknown stock; drops sold-out and redirected products", () => {
    const handles = buyableHandles([
      { handle: "in", stock_state: "in" },
      { handle: "low", stock_state: "low" },
      { handle: "unknown" },
      { handle: "out", stock_state: "out" },
      {
        handle: "gone",
        stock_state: "in",
        metadata: {
          manufacturer_discontinued: true,
          redirect_to_successor: true,
          successor_id: "prod_2",
        },
      },
    ]);
    expect([...handles]).toEqual(["in", "low", "unknown"]);
  });
});
