import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { attachManifestImages, type MediaManifest } from "../../src/lib/attach-images";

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
  testSuite: ({ getContainer }) => {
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

      it("attaches images + thumbnail, keeps staff photos, reports missing; re-run is a no-op", async () => {
        const dry = await attachManifestImages(getContainer(), manifest(), BASE, { dryRun: true });
        expect(dry.counts).toEqual({ attached: 1, unchanged: 0, kept: 1, missing: 1 });
        expect((await read(ids["erp-1"]!)).images).toHaveLength(0);

        const first = await attachManifestImages(getContainer(), manifest(), `${BASE}/`);
        expect(first.counts).toEqual({ attached: 1, unchanged: 0, kept: 1, missing: 1 });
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
        expect(again.counts).toEqual({ attached: 0, unchanged: 1, kept: 1, missing: 1 });
        expect((await read(ids["erp-1"]!)).images).toHaveLength(1);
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
