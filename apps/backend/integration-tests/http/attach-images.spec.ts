import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { attachManifestImages, type MediaManifest } from "../../src/lib/attach-images";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { afterPhotoRead } from "../helpers/after-photo-read";
import { staffUser } from "../helpers/staff";

jest.setTimeout(120 * 1000);

const BASE = "https://media.example.test";

const manifest = (hash = "aaaa1111"): MediaManifest => ({
  products: [
    {
      external_id: "erp-1",
      handle: "cam-1",
      images: [
        {
          rank: 1,
          alt: "Uniview IPC3612LB IP camera",
          url_key: `products/cam-1-1-${hash}-1200.jpg`,
          thumbnail_key: `products/cam-1-1-${hash}-400.jpg`,
        },
      ],
    },
    {
      external_id: "erp-2",
      handle: "cam-2",
      images: [
        {
          rank: 1,
          alt: "B",
          url_key: "products/cam-2-1-b-1200.jpg",
          thumbnail_key: "products/cam-2-1-b-400.jpg",
        },
      ],
    },
    {
      external_id: "erp-missing",
      handle: "x",
      images: [
        { rank: 1, alt: "x", url_key: "products/x.jpg", thumbnail_key: "products/x-400.jpg" },
      ],
    },
  ],
});

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("loader images from media-manifest.json (#64, #65)", () => {
      let ids: Record<string, string>;

      beforeEach(async () => {
        const { result } = await createProductsWorkflow(getContainer()).run({
          input: {
            products: ["erp-1", "erp-2"].map((external_id) => ({
              title: external_id,
              handle: `p-${external_id}`,
              external_id,
              status: ProductStatus.PUBLISHED,
              metadata: { needs_photo: true, model_number: "M" },
              options: [{ title: "Default", values: ["Default"] }],
              variants: [
                {
                  title: "Default",
                  options: { Default: "Default" },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 100 }],
                },
              ],
            })),
          },
        });
        ids = Object.fromEntries(result.map((p) => [p.external_id!, p.id]));
        // erp-2 already has a staff-uploaded photo.
        await getContainer()
          .resolve(Modules.PRODUCT)
          .updateProducts(ids["erp-2"]!, {
            images: [{ url: "https://media.example.test/staff-photo-01J.jpg" }],
            thumbnail: "https://media.example.test/staff-photo-01J.jpg",
          });
      });

      const read = (id: string) =>
        getContainer()
          .resolve(Modules.PRODUCT)
          .retrieveProduct(id, { relations: ["images"], select: ["id", "thumbnail", "metadata"] });

      it("keeps a photo that staff add while it runs (issue 2480)", async () => {
        const mine = "https://media.example.test/staff-photo-02J.jpg";
        const products = getContainer().resolve(Modules.PRODUCT);
        await products.updateProducts(ids["erp-2"]!, { images: [], thumbnail: null });
        const [{ counts }] = await afterPhotoRead(
          getContainer(),
          ids["erp-2"]!,
          () => attachManifestImages(getContainer(), manifest(), BASE),
          () => products.updateProducts(ids["erp-2"]!, { images: [{ url: mine }] }),
        );
        expect(counts).toEqual({ attached: 1, unchanged: 0, kept: 1, missing: 1, busy: 0 });
        expect((await read(ids["erp-2"]!)).images.map((i) => i.url)).toEqual([mine]);
      });

      it("goes on after a product whose photos are busy, and reports it (issue 2480)", async () => {
        await getContainer()
          .resolve(Modules.LOCKING)
          .execute(`product-photos:${ids["erp-1"]}`, async () => {
            const { counts, rows } = await attachManifestImages(getContainer(), manifest(), BASE);
            expect(counts).toEqual({ attached: 0, unchanged: 0, kept: 1, missing: 1, busy: 1 });
            expect(rows.find((r) => r.action === "busy")?.product_id).toBe(ids["erp-1"]);
          });
        expect((await read(ids["erp-1"]!)).images).toHaveLength(0);
        const again = await attachManifestImages(getContainer(), manifest(), BASE);
        expect(again.counts).toMatchObject({ attached: 1, busy: 0 });
      });

      it("attaches images + thumbnail, keeps staff photos, reports missing; re-run is a no-op", async () => {
        const dry = await attachManifestImages(getContainer(), manifest(), BASE, { dryRun: true });
        expect(dry.counts).toEqual({ attached: 1, unchanged: 0, kept: 1, missing: 1, busy: 0 });
        expect((await read(ids["erp-1"]!)).images).toHaveLength(0);

        const first = await attachManifestImages(getContainer(), manifest(), `${BASE}/`);
        expect(first.counts).toEqual({ attached: 1, unchanged: 0, kept: 1, missing: 1, busy: 0 });
        const p1 = await read(ids["erp-1"]!);
        expect(p1.images.map((i) => [i.url, i.metadata])).toEqual([
          [`${BASE}/products/cam-1-1-aaaa1111-1200.jpg`, { alt: "Uniview IPC3612LB IP camera" }],
        ]);
        expect(p1.thumbnail).toBe(`${BASE}/products/cam-1-1-aaaa1111-400.jpg`);
        expect(p1.metadata).toMatchObject({ needs_photo: false, model_number: "M" });

        const p2 = await read(ids["erp-2"]!);
        expect(p2.images.map((i) => i.url)).toEqual([`${BASE}/staff-photo-01J.jpg`]);
        expect(p2.thumbnail).toBe(`${BASE}/staff-photo-01J.jpg`);

        const again = await attachManifestImages(getContainer(), manifest(), BASE);
        expect(again.counts).toEqual({ attached: 0, unchanged: 1, kept: 1, missing: 1, busy: 0 });
        expect((await read(ids["erp-1"]!)).images).toHaveLength(1);
      });

      it("noindex: lifted when no_photo was the only reason; kept otherwise; staff flags untouched", async () => {
        const products = getContainer().resolve(Modules.PRODUCT);
        const { result } = await createProductsWorkflow(getContainer()).run({
          input: {
            products: [
              ["erp-3", { seo_noindex: true, seo_noindex_auto: ["no_photo", "unchecked_copy"] }],
              ["erp-4", { seo_noindex: true }],
            ].map(([external_id, metadata]) => ({
              title: external_id as string,
              handle: `p-${external_id}`,
              external_id: external_id as string,
              status: ProductStatus.PUBLISHED,
              metadata: { needs_photo: true, ...(metadata as object) },
              options: [{ title: "Default", values: ["Default"] }],
              variants: [
                {
                  title: "Default",
                  options: { Default: "Default" },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 100 }],
                },
              ],
            })),
          },
        });
        const id = Object.fromEntries(result.map((p) => [p.external_id!, p.id]));
        await products.updateProducts(ids["erp-1"]!, {
          metadata: { seo_noindex: true, seo_noindex_auto: ["no_photo"] },
        });
        const m = (external_id: string) => ({
          external_id,
          handle: external_id,
          images: [
            {
              rank: 1,
              alt: external_id,
              url_key: `products/${external_id}-1200.jpg`,
              thumbnail_key: `products/${external_id}-400.jpg`,
            },
          ],
        });
        const both = { products: [m("erp-1"), m("erp-3"), m("erp-4")] };

        const first = await attachManifestImages(getContainer(), both, BASE);
        expect(first.counts.attached).toBe(3);
        const meta = async (pid: string) => (await read(pid)).metadata!;
        // no_photo only → cleared
        expect(await meta(ids["erp-1"]!)).not.toHaveProperty("seo_noindex");
        expect(await meta(ids["erp-1"]!)).not.toHaveProperty("seo_noindex_auto");
        // both reasons → stays noindex, unchecked_copy only
        expect(await meta(id["erp-3"]!)).toMatchObject({
          seo_noindex: true,
          seo_noindex_auto: ["unchecked_copy"],
        });
        // staff-set (no _auto) → untouched
        expect(await meta(id["erp-4"]!)).toMatchObject({ seo_noindex: true });
        // re-run → unchanged
        const again = await attachManifestImages(getContainer(), both, BASE);
        expect(again.counts).toEqual({ attached: 0, unchanged: 3, kept: 0, missing: 0, busy: 0 });
      });

      it("a staff save of seo_noindex deletes seo_noindex_auto (staff own the flag)", async () => {
        await getContainer()
          .resolve(Modules.PRODUCT)
          .updateProducts(ids["erp-1"]!, {
            metadata: { seo_noindex: true, seo_noindex_auto: ["no_photo"] },
          });
        await seedRoles(getContainer());
        const seo = await staffUser(getContainer(), "content_seo");
        const res = await api.post(
          `/admin/products/${ids["erp-1"]}`,
          { metadata: { seo_noindex: true } },
          { headers: seo.headers, validateStatus: () => true },
        );
        expect(res.status).toBe(200);
        const meta = (await read(ids["erp-1"]!)).metadata!;
        expect(meta.seo_noindex).toBe(true);
        expect(meta).not.toHaveProperty("seo_noindex_auto");
        // import:images now leaves the staff flag alone.
        await attachManifestImages(getContainer(), manifest(), BASE);
        expect((await read(ids["erp-1"]!)).metadata).toMatchObject({ seo_noindex: true });
      });

      it("a new photo (new hash) replaces the loader's old one, not duplicates it", async () => {
        await attachManifestImages(getContainer(), manifest("aaaa1111"), BASE);
        const second = await attachManifestImages(getContainer(), manifest("bbbb2222"), BASE);
        expect(second.counts.attached).toBe(1);
        const p1 = await read(ids["erp-1"]!);
        expect(p1.images.map((i) => i.url)).toEqual([`${BASE}/products/cam-1-1-bbbb2222-1200.jpg`]);
        expect(p1.thumbnail).toBe(`${BASE}/products/cam-1-1-bbbb2222-400.jpg`);
      });
    });
  },
});
