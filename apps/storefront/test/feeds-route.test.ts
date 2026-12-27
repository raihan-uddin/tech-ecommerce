import { beforeEach, describe, expect, it, vi } from "vitest";

// The feed route (epic 501): a down backend answers 503, never an empty feed (which would delist
// every product in Merchant Center and Meta).

const listProductsForFeed = vi.fn();
const listCategories = vi.fn();
const getStorefrontSettings = vi.fn();
vi.mock("../src/lib/data/products.ts", () => ({ listProductsForFeed }));
vi.mock("../src/lib/data/categories.ts", () => ({ listCategories }));
vi.mock("../src/lib/data/settings.ts", () => ({ getStorefrontSettings }));

const { MedusaUnavailableError } = await import("../src/lib/data/store.ts");
const { dynamic, GET } = await import("../src/app/feeds/[file]/route.ts");

const call = (file: string) =>
  GET(new Request(`https://shop.test/feeds/${file}`), {
    params: Promise.resolve({ file }),
  } as never);

// A stored route handler answers 500, not 503, while the backend is away (e2e: backend-away.spec.ts).
it("is made per request, also when the build had a backend", () => {
  expect(dynamic).toBe("force-dynamic");
});

it("a name that is no feed is a 404 and reads nothing", async () => {
  expect((await call("nope.xml")).status).toBe(404);
  expect(listProductsForFeed).not.toHaveBeenCalled();
});

// Cloudflare keeps a .csv without this header: old prices and stock.
it("no answer is kept by a cache: 200, 404, 503, and the counts", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  listCategories.mockResolvedValue([]);
  getStorefrontSettings.mockResolvedValue(null);
  const { GET: counts } = await import("../src/app/feeds/status/route.ts");
  const answers = async () =>
    (await Promise.all([call("google.xml"), call("meta.csv"), call("nope.csv"), counts()])).map(
      (res) => [res.status, res.headers.get("cache-control")],
    );
  listProductsForFeed.mockResolvedValue([]);
  expect(await answers()).toEqual([200, 200, 404, 200].map((s) => [s, "no-store"]));
  listProductsForFeed.mockRejectedValue(new MedusaUnavailableError("down"));
  expect(await answers()).toEqual([503, 503, 404, 503].map((s) => [s, "no-store"]));
});

describe("GET /feeds/[file]", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    listCategories.mockResolvedValue([]);
    getStorefrontSettings.mockResolvedValue(null);
  });

  it.each(["google.xml", "meta.csv"])(
    "%s: backend unavailable → 503 with retry-after",
    async (file) => {
      listProductsForFeed.mockRejectedValue(new MedusaUnavailableError("down"));
      const res = await call(file);
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("600");
      expect(await res.text()).not.toContain("<rss");
    },
  );

  it("serves the feeds with their content types when the backend answers", async () => {
    listProductsForFeed.mockResolvedValue([]);
    const xml = await call("google.xml");
    expect(xml.status).toBe(200);
    expect(xml.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    const csv = await call("meta.csv");
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(await csv.text()).not.toContain("shipping");
  });

  it("puts the checkout zone fees on the Google feed and not a free-delivery threshold", async () => {
    listProductsForFeed.mockResolvedValue([
      {
        id: "prod_1",
        handle: "uniview-ipc",
        title: "Uniview turret",
        thumbnail: "https://media.shop.test/a.webp",
        images: [{ url: "https://media.shop.test/a.webp" }],
        description: "A turret camera.",
        metadata: { model_number: "IPC" },
        stock_state: "in",
        variants: [
          {
            id: "variant_1",
            calculated_price: { calculated_amount: 2850, original_amount: 2850 },
          },
        ],
      },
    ]);
    getStorefrontSettings.mockResolvedValue({
      delivery: { inside_dhaka: 60, outside_dhaka: 120, free_over: 5000 },
    });
    const xml = await (await call("google.xml")).text();
    expect(xml).toContain("<g:service>Inside Dhaka</g:service><g:price>60.00 BDT</g:price>");
    expect(xml).toContain("<g:service>Outside Dhaka</g:service><g:price>120.00 BDT</g:price>");
    expect(xml).not.toContain("<g:price>0.00 BDT</g:price>");
    expect(xml).not.toContain("sale_price_effective_date");
  });

  it("serves the Google feed without shipping when a zone fee is missing", async () => {
    listProductsForFeed.mockResolvedValue([
      {
        id: "prod_1",
        handle: "uniview-ipc",
        title: "Uniview turret",
        thumbnail: "https://media.shop.test/a.webp",
        images: [{ url: "https://media.shop.test/a.webp" }],
        description: "A turret camera.",
        metadata: {},
        stock_state: "in",
        variants: [{ id: "variant_1", calculated_price: { calculated_amount: 2850 } }],
      },
    ]);
    getStorefrontSettings.mockResolvedValue({ delivery: { inside_dhaka: 60 } });
    expect(await (await call("google.xml")).text()).not.toContain("<g:shipping>");
  });
});
