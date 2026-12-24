import { BigNumber } from "@medusajs/framework/utils";
import { PUBLIC_METADATA_KEYS } from "../import-catalogue";
import { customerFacing } from "../order-privacy";
import { PRIVATE_KEYS } from "../product-privacy";

const EMAIL = "staff@example.test";
const product = (metadata: unknown = { features: ["IR"], reviewed_by: EMAIL }) => ({
  id: "prod_1",
  metadata,
});
const shown = (v: unknown) => JSON.parse(JSON.stringify(customerFacing(v)));

describe("product metadata in store answers (issues 65, 1736)", () => {
  it("cleans a product's metadata wherever the product is nested", () => {
    const clean = { id: "prod_1", metadata: { features: ["IR"] } };
    expect(shown(product())).toEqual(clean);
    expect(shown({ products: [product()] })).toEqual({ products: [clean] });
    expect(shown({ collections: [{ products: [product()] }] })).toEqual({
      collections: [{ products: [clean] }],
    });
    expect(shown({ cart: { items: [{ product: product() }] } })).toEqual({
      cart: { items: [{ product: clean }] },
    });
    // Inside an order every metadata key is private unless named (order-privacy.ts).
    expect(shown({ order: { items: [{ variant: { product: product() } }] } })).toEqual({
      order: { items: [{ variant: { product: { id: "prod_1", metadata: {} } } }] },
    });
  });

  it("hides our bookkeeping and keeps a public reviewer and every other key", () => {
    expect(
      shown(
        product({
          seo_noindex_auto: ["no_photo"],
          seo_noindex: true,
          reviewed_by: "Sales",
          content_status: "unique",
        }),
      ),
    ).toEqual({ id: "prod_1", metadata: { seo_noindex: true, reviewed_by: "Sales" } });
    for (const metadata of [null, "text", ["a"], {}]) {
      expect(shown(product(metadata))).toEqual(JSON.parse(JSON.stringify(product(metadata))));
    }
  });

  it("sorts every product key the loader writes: a new one must be named here as public or private", () => {
    const shoppers = [
      "model_number",
      "mpn",
      "warranty",
      "key_specs",
      "features",
      "unit",
      "sell_by_length",
      "needs_photo",
      "seo_noindex",
      "manufacturer_discontinued",
    ];
    const ours = [
      "seo_noindex_auto",
      "content_status",
      "import_status",
      "import_copy",
      "in_stock_min",
      "erp_id",
      "erp_name",
      "research_confidence",
      "needs_check",
      "primary_category_id",
    ];
    expect([...PRIVATE_KEYS].sort()).toEqual([...ours].sort());
    for (const key of PUBLIC_METADATA_KEYS) expect([...shoppers, ...ours]).toContain(key);
    const all = Object.fromEntries([...shoppers, ...ours].map((k) => [k, "x"]));
    expect(Object.keys(shown(product(all)).metadata)).toEqual(shoppers);
  });

  it("keeps the JSON form of big numbers and dates", () => {
    const at = new Date("2026-12-24T10:00:00.000Z");
    const cart = {
      total: new BigNumber(5400.5),
      raw_total: { value: "5400.5", precision: 20 },
      created_at: at,
      items: [{ unit_price: new BigNumber("0"), product: { ...product(), created_at: at } }],
    };
    expect(shown({ cart })).toEqual({
      cart: {
        total: 5400.5,
        raw_total: { value: "5400.5", precision: 20 },
        created_at: at.toJSON(),
        items: [
          {
            unit_price: 0,
            product: { id: "prod_1", metadata: { features: ["IR"] }, created_at: at.toJSON() },
          },
        ],
      },
    });
  });

  it("looks into an object that prints itself as a plain object", () => {
    expect(shown({ product: { toJSON: () => product() } })).toEqual({
      product: { id: "prod_1", metadata: { features: ["IR"] } },
    });
  });

  it("never changes the value it is given, and copies nothing when there is nothing to hide", () => {
    const body = { products: [product(), product({ features: ["IR"] })] };
    const out = customerFacing(body) as typeof body;
    expect(body.products[0]!.metadata).toHaveProperty("reviewed_by", EMAIL);
    expect(out.products[1]).toBe(body.products[1]);
    const clean = { products: [product({ features: ["IR"] })] };
    expect(customerFacing(clean)).toBe(clean);
  });
});
