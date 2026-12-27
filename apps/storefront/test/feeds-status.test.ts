import { beforeEach, describe, expect, it, vi } from "vitest";

const listProductsForFeed = vi.fn();
const listCategories = vi.fn();
const getStorefrontSettings = vi.fn();
vi.mock("../src/lib/data/products.ts", () => ({ listProductsForFeed }));
vi.mock("../src/lib/data/categories.ts", () => ({ listCategories }));
vi.mock("../src/lib/data/settings.ts", () => ({ getStorefrontSettings }));

const { MedusaUnavailableError } = await import("../src/lib/data/store.ts");
const { dynamic, GET } = await import("../src/app/feeds/status/route.ts");

const product = {
  id: "prod_secret",
  handle: "uniview-ipc",
  title: "Uniview turret",
  thumbnail: "https://media.shop.test/a.webp",
  images: [{ url: "https://media.shop.test/a.webp" }],
  description: "A turret camera.",
  metadata: {},
  stock_state: "in",
  variants: [{ id: "variant_1", calculated_price: { calculated_amount: 2850 } }],
};

describe("GET /feeds/status", () => {
  it("is made per request, like the feed files", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    listCategories.mockResolvedValue([]);
    getStorefrontSettings.mockResolvedValue(null);
  });

  it("answers 503 when the catalogue cannot be read", async () => {
    listProductsForFeed.mockRejectedValue(new MedusaUnavailableError("down"));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("600");
  });

  it("returns counts only, with shipping when both fees are set", async () => {
    listProductsForFeed.mockResolvedValue([
      product,
      { ...product, id: "prod_hidden", description: " " },
    ]);
    getStorefrontSettings.mockResolvedValue({
      delivery: { inside_dhaka: 60, outside_dhaka: 120, free_over: 5000 },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("prod_secret");
    expect(body).toMatchObject({
      included: 1,
      shipping: "shown",
      inside: 60,
      outside: 120,
    });
    expect(body.excluded.no_description).toBe(1);
  });

  it("says shipping is missing when a fee is missing", async () => {
    listProductsForFeed.mockResolvedValue([]);
    getStorefrontSettings.mockResolvedValue({ delivery: { outside_dhaka: 120 } });
    const body = await (await GET()).json();
    expect(body).toMatchObject({
      included: 0,
      shipping: "missing",
      inside: null,
      outside: null,
    });
  });
});
