import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { PriceListStatus, PriceListType, ProductStatus } from "@medusajs/framework/utils";
import { createPriceListsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { buildSearchDocuments, type SearchDocument } from "../../src/lib/search/documents";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const DAY = 24 * 60 * 60 * 1000;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("search index documents: price, compare_at and needs_photo (issue 1026)", () => {
      let seeded: SeedStoreResult;
      // handle → product id and its variant ids, in the order given
      let ids: Record<string, { id: string; variants: string[] }>;
      let docs: Record<string, SearchDocument>;

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        const product = (
          handle: string,
          amounts: number[],
          over: Record<string, unknown> = {},
        ) => ({
          title: handle,
          handle,
          status: ProductStatus.PUBLISHED,
          options: [{ title: "Size", values: amounts.map((_, i) => `s${i}`) }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: amounts.map((amount, i) => ({
            title: `s${i}`,
            sku: `${handle}-${i}`,
            options: { Size: `s${i}` },
            manage_inventory: false,
            prices: [{ currency_code: "bdt", amount }],
          })),
          ...over,
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("on-sale", [5000]),
              product("no-sale", [3000]),
              product("sale-ended", [6000]),
              // The second variant is the cheapest only because of its sale price.
              product("two-variants", [4000, 4500]),
              product("needs-photo", [2000], {
                thumbnail: "https://example.com/old.jpg",
                metadata: { needs_photo: true },
              }),
            ],
          },
        });
        ids = Object.fromEntries(
          result.map((p) => [p.handle, { id: p.id, variants: p.variants.map((v) => v.id) }]),
        );
        const sale = (title: string, prices: [string, number][], dates: object = {}) => ({
          title,
          description: title,
          status: PriceListStatus.ACTIVE,
          type: PriceListType.SALE,
          prices: prices.map(([variant_id, amount]) => ({
            variant_id,
            amount,
            currency_code: "bdt",
          })),
          ...dates,
        });
        await createPriceListsWorkflow(container).run({
          input: {
            price_lists_data: [
              sale("Running sale", [
                [ids["on-sale"]!.variants[0]!, 4200],
                [ids["two-variants"]!.variants[1]!, 3500],
              ]),
              sale("Ended sale", [[ids["sale-ended"]!.variants[0]!, 5000]], {
                starts_at: new Date(Date.now() - 10 * DAY).toISOString(),
                ends_at: new Date(Date.now() - DAY).toISOString(),
              }),
            ],
          },
        });

        // The build `search:reindex` runs (all products), against the real database.
        const built = await buildSearchDocuments(container);
        docs = Object.fromEntries(built.docs.map((d) => [d.handle, d]));
      });

      it("an active sale: price is the sale price, compare_at the former price", () => {
        expect(docs["on-sale"]).toMatchObject({ price: 4200, compare_at: 5000 });
      });

      it("no sale, or a sale that has ended: the base price and no compare_at", () => {
        expect(docs["no-sale"]!.price).toBe(3000);
        expect(docs["no-sale"]).not.toHaveProperty("compare_at");
        expect(docs["sale-ended"]!.price).toBe(6000);
        expect(docs["sale-ended"]).not.toHaveProperty("compare_at");
      });

      it("several variants: the lowest calculated price, with that variant's former price", () => {
        expect(docs["two-variants"]).toMatchObject({ price: 3500, compare_at: 4500 });
      });

      it("needs_photo comes from the product metadata", () => {
        expect(docs["needs-photo"]).toMatchObject({ needs_photo: true, price: 2000 });
        expect(docs["on-sale"]!.needs_photo).toBe(false);
      });

      it("one source: every document's price is the Store API's calculated price", async () => {
        const res = await api.get(
          `/store/products?region_id=${seeded.regionId}&fields=handle,*variants.calculated_price&limit=50`,
          { headers: { "x-publishable-api-key": seeded.publishableKey } },
        );
        type Calc = { calculated_amount: number; original_amount: number };
        const products = res.data.products as {
          handle: string;
          variants: { calculated_price: Calc }[];
        }[];
        expect(products).toHaveLength(Object.keys(ids).length);
        for (const p of products) {
          const [cheapest] = p.variants
            .map((v) => v.calculated_price)
            .sort((a, b) => a.calculated_amount - b.calculated_amount);
          expect(docs[p.handle]!.price).toBe(cheapest!.calculated_amount);
          expect(docs[p.handle]!.compare_at).toBe(
            cheapest!.original_amount > cheapest!.calculated_amount
              ? cheapest!.original_amount
              : undefined,
          );
        }
      });

      it("a single product (the sync after an edit) gets the same prices", async () => {
        const { docs: one } = await buildSearchDocuments(getContainer(), [ids["on-sale"]!.id]);
        expect(one).toHaveLength(1);
        expect(one[0]).toMatchObject({ price: 4200, compare_at: 5000 });
      });
    });
  },
});
