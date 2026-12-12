import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
// More than the 100 newest products the home page loads for its Featured row.
const NEWER = 120;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET /store/featured-products (issue 1118)", () => {
      let seeded: SeedStoreResult;
      let manager: Record<string, string>;
      const ids: Record<string, string> = {};

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        manager = (await staffUser(container, "manager")).headers;
        const product = (handle: string, extra: Record<string, unknown> = {}) => ({
          title: handle,
          handle,
          status: ProductStatus.PUBLISHED,
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount: 3000 }],
            },
          ],
          ...extra,
        });
        const create = async (products: ReturnType<typeof product>[]) => {
          const { result } = await createProductsWorkflow(container).run({ input: { products } });
          for (const p of result) ids[p.handle!] = p.id;
        };
        // The oldest products first; then more new ones than the home page reads.
        await create([product("old-plain")]);
        await create([product("old-flagged", { metadata: { featured: true } })]);
        await create([
          product("flagged-hidden", { metadata: { featured: true, seo_noindex: true } }),
          product("flagged-draft", { metadata: { featured: true }, status: ProductStatus.DRAFT }),
          product("switched-off", { metadata: { featured: false } }),
        ]);
        await create(Array.from({ length: NEWER }, (_, i) => product(`newer-${i}`)));
      });

      const store = (path: string) =>
        api.get(path, { headers: { "x-publishable-api-key": seeded.publishableKey }, ...ok });
      const featuredIds = async (query = "") =>
        ((await store(`/store/featured-products${query}`)).data.products as { id: string }[]).map(
          (p) => p.id,
        );

      it("an old product switched on in admin is returned, however many newer products there are", async () => {
        // The home page's own scan (the newest 100) does not reach either old product.
        const newest = await store("/store/products?limit=100&order=-created_at&fields=id");
        const scanned = (newest.data.products as { id: string }[]).map((p) => p.id);
        expect(scanned).not.toContain(ids["old-flagged"]);
        expect(scanned).not.toContain(ids["old-plain"]);

        // Published, switched on and not hidden from Google; nothing else.
        const started = Date.now();
        expect(await featuredIds()).toEqual([ids["old-flagged"]]);
        console.log(`featured-products over ${NEWER + 5} products: ${Date.now() - started} ms`);

        // Staff switch an old product on in admin: it is returned too, newest first.
        const on = await api.post(
          `/admin/products/${ids["old-plain"]}/details`,
          { featured: true },
          { headers: manager, ...ok },
        );
        expect(on.status).toBe(200);
        await api.post(
          `/admin/products/${ids["newer-0"]}/details`,
          { featured: true },
          { headers: manager, ...ok },
        );
        const flagged = [ids["newer-0"], ids["old-flagged"], ids["old-plain"]];
        expect(await featuredIds()).toEqual(flagged);
        expect(await featuredIds("?limit=2")).toEqual(flagged.slice(0, 2));

        // The storefront's second read: the cards of those ids, with prices.
        const cards = await store(
          `/store/products?${flagged.map((id) => `id[]=${id}`).join("&")}&order=-created_at` +
            `&region_id=${seeded.regionId}&fields=id,handle,metadata,*variants.calculated_price`,
        );
        expect(cards.status).toBe(200);
        expect((cards.data.products as { handle: string }[]).map((p) => p.handle)).toEqual([
          "newer-0",
          "old-flagged",
          "old-plain",
        ]);
        expect(cards.data.products[2].metadata.featured).toBe(true);
        expect(cards.data.products[2].variants[0].calculated_price.calculated_amount).toBe(3000);

        // Switched off again: gone.
        await api.post(
          `/admin/products/${ids["old-plain"]}/details`,
          { featured: false },
          { headers: manager, ...ok },
        );
        expect(await featuredIds()).toEqual([ids["newer-0"], ids["old-flagged"]]);
      });

      it("needs the shop's publishable key and a sensible limit", async () => {
        expect((await api.get("/store/featured-products", ok)).status).toBe(400);
        for (const limit of ["0", "51", "1.5", "many"]) {
          const res = await store(`/store/featured-products?limit=${limit}`);
          expect([limit, res.status]).toEqual([limit, 400]);
        }
      });
    });
  },
});
