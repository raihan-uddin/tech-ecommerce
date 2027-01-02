import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { readProductMedia, usageKey } from "../../src/lib/media-places";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { BRAND_MODULE } from "../../src/modules/brand";
import type BrandModuleService from "../../src/modules/brand/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { MEDIA_MODULE } from "../../src/modules/media";
import type MediaModuleService from "../../src/modules/media/service";
import { priceLockKey } from "../../src/lib/variant-price-lock";
import {
  FILE_BUSY_MESSAGE,
  PHOTO_DELETED_MESSAGE,
  PHOTO_FILE_BUSY_MESSAGE,
  PHOTOS_BUSY_MESSAGE,
} from "../../src/lib/price-margin-text";
import { afterPhotoRead } from "../helpers/after-photo-read";
import { beforePhotoWrite } from "../helpers/before-photo-write";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };

// Smallest buffers that start like a real file of each type: the server reads only the first bytes.
const PNG = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.alloc(64, 7)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 9)]);
const WEBP = Buffer.concat([
  Buffer.from("RIFF", "latin1"),
  Buffer.alloc(4),
  Buffer.from("WEBP", "latin1"),
  Buffer.alloc(32, 3),
]);

/** A small but well-formed PDF (header, body, end marker) plus any extra bytes before the end. */
const pdf = (extra = "") =>
  Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n${extra}trailer\n<< /Root 1 0 R >>\n%%EOF\n`,
    "latin1",
  );

const file = (filename: string, bytes: Buffer, extra: Record<string, unknown> = {}) => ({
  filename,
  content: bytes.toString("base64"),
  ...extra,
});

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("media library (issue 808)", () => {
      let seo: Awaited<ReturnType<typeof staffUser>>;

      beforeEach(async () => {
        await seedRoles(getContainer());
        seo = await staffUser(getContainer(), "content_seo");
      });

      const upload = (files: unknown[], headers = seo.headers) =>
        api.post("/admin/media", { files }, { headers, ...ok });
      const list = (query = "", headers = seo.headers) =>
        api.get(`/admin/media${query}`, { headers, ...ok });
      const audit = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries(
            { entity_type: ["media", "product"] },
            { order: { created_at: "ASC" } },
          );
      const makeProduct = async (title: string, handle: string, images: string[] = []) => {
        const {
          result: [p],
        } = await createProductsWorkflow(getContainer()).run({
          input: {
            products: [
              {
                title,
                handle,
                status: "published",
                ...(images.length ? { images: images.map((url) => ({ url })) } : {}),
                options: [{ title: "Default", values: ["Default"] }],
                variants: [{ title: "Default", options: { Default: "Default" } }],
              },
            ],
          },
        });
        return p!;
      };
      const productImages = async (id: string) => {
        const p = await getContainer()
          .resolve(Modules.PRODUCT)
          .retrieveProduct(id, { relations: ["images"], select: ["id", "thumbnail"] });
        return {
          urls: [...(p.images ?? [])].sort((a, b) => a.rank - b.rank).map((i) => i.url),
          thumbnail: p.thumbnail,
        };
      };

      it("uploads images: stored by their bytes under generated keys, listed, searchable, audited", async () => {
        const res = await upload([
          file("../../etc/Dome Camera.PNG", PNG, {
            alt: { en: "White dome camera", bn: "সাদা ডোম ক্যামেরা" },
            tags: ["dome", "Dome", "hikvision"],
          }),
          file("front.jpg", JPEG),
          file("side.webp", WEBP),
        ]);
        expect(res.status).toBe(201);
        const items = res.data.items as {
          id: string;
          file_key: string;
          url: string;
          filename: string;
          mime_type: string;
          size_bytes: number;
          alt: { en?: string; bn?: string } | null;
          tags: string[];
          source: string;
          kind: string;
        }[];
        expect(items.map((i) => i.mime_type)).toEqual(["image/png", "image/jpeg", "image/webp"]);
        // The declared name is only a label: sanitised, the right extension, never a path.
        expect(items[0]).toMatchObject({
          filename: "Dome Camera.png",
          alt: { en: "White dome camera", bn: "সাদা ডোম ক্যামেরা" },
          tags: ["dome", "hikvision"],
          source: "upload",
          kind: "image",
          size_bytes: PNG.length,
        });
        for (const i of items) {
          expect(i.file_key).toMatch(/media-[0-9a-f-]{36}\.(png|jpg|webp)$/);
          expect(i.file_key).not.toMatch(/etc|passwd|Dome|\.\./);
          expect(i.url).toContain(i.file_key.split("/").pop());
        }
        // The stored bytes are the uploaded bytes.
        const files = getContainer().resolve(Modules.FILE);
        expect((await files.getAsBuffer(items[0]!.file_key)).equals(PNG)).toBe(true);
        expect((await files.getAsBuffer(items[1]!.file_key)).equals(JPEG)).toBe(true);

        // Listed, searchable by name, alt text in both languages and tag; filters work.
        expect((await list()).data.count).toBe(3);
        for (const q of ["dome camera", "ডোম", "hikvision", "white"]) {
          const found = (await list(`?q=${encodeURIComponent(q)}`)).data.items as { id: string }[];
          expect({ q, ids: found.map((f) => f.id) }).toEqual({ q, ids: [items[0]!.id] });
        }
        expect((await list("?mime=image/webp")).data.items).toHaveLength(1);
        expect((await list("?source=product")).data.count).toBe(0);
        expect((await list("?kind=document")).data.count).toBe(0);

        // Audited with names and sizes only: no bytes, no alt text.
        const entries = (await audit()).filter((e) => e.action === "media.upload");
        expect(entries).toHaveLength(3);
        expect(entries[0]).toMatchObject({
          actor_user_id: seo.user.id,
          entity_id: items[0]!.id,
          after: { filename: "Dome Camera.png", mime_type: "image/png", size_bytes: PNG.length },
        });
        expect(JSON.stringify(entries)).not.toMatch(/iVBOR|White dome/);
      });

      it("refuses files that are not images by their bytes, whatever they are named, and stores nothing", async () => {
        const bad: [string, Buffer][] = [
          ["photo.jpg", Buffer.from("<!doctype html><script>alert(1)</script>")],
          ["logo.png", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')],
          ["anim.webp", Buffer.from("GIF89a\x01\x00", "latin1")],
          ["spec.jpg", Buffer.from("%PDF-1.7\n")],
          ["empty.png", Buffer.alloc(0)],
        ];
        for (const [name, bytes] of bad) {
          const res = await upload([file(name, bytes)]);
          expect({ name, status: res.status }).toEqual({ name, status: 400 });
        }
        // One bad file refuses the whole request: the good one is not stored either.
        const mixed = await upload([
          file("good.png", PNG),
          file("evil.jpg", Buffer.from("<html>")),
        ]);
        expect(mixed.status).toBe(400);
        expect(mixed.data.message).toMatch(/not a valid JPEG, PNG, WebP or AVIF image/);
        expect((await list()).data.count).toBe(0);

        // Bad bodies: not base64, too big, too many, extra fields, no files.
        expect((await upload([{ filename: "a.png", content: "<svg>" }])).status).toBe(400);
        const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
        const tooBig = await upload([file("big.png", big)]);
        expect(tooBig.status).toBe(400);
        expect(tooBig.data.message).toMatch(/5 MB limit/);
        expect(
          (await upload(Array.from({ length: 5 }, (_, i) => file(`${i}.png`, PNG)))).status,
        ).toBe(400);
        expect((await upload([])).status).toBe(400);
        expect(
          (
            await api.post(
              "/admin/media",
              { files: [file("a.png", PNG)], x: 1 },
              { headers: seo.headers, ...ok },
            )
          ).status,
        ).toBe(400);
        expect((await list()).data.count).toBe(0);
      });

      it("lists the photos products and brands already use, with where they are used, and searches by product", async () => {
        const camera = await makeProduct("Hikvision Dome 4MP", "hik-dome-4mp", [
          "https://media.example.test/products/hik-dome-4mp-1-800.webp",
          "https://media.example.test/products/hik-dome-4mp-2-800.webp",
        ]);
        await makeProduct("Dahua Bullet", "dahua-bullet", [
          "https://media.example.test/products/dahua-bullet-1-800.webp",
        ]);
        const all = await list();
        expect(all.data.count).toBe(3);
        const items = all.data.items as {
          id: string;
          url: string;
          source: string;
          filename: string;
          mime_type: string;
          used_in: { type: string; id: string; title: string }[];
        }[];
        expect(items.every((i) => i.source === "product" && i.mime_type === "image/webp")).toBe(
          true,
        );
        const first = items.find((i) => i.url.endsWith("hik-dome-4mp-1-800.webp"))!;
        expect(first.filename).toBe("hik-dome-4mp-1-800.webp");
        expect(first.used_in).toEqual([
          { type: "product", id: camera.id, title: "Hikvision Dome 4MP", handle: "hik-dome-4mp" },
        ]);

        // Search by the product that uses a file, by its handle and by the file name.
        expect((await list("?q=hikvision")).data.items).toHaveLength(2);
        expect((await list("?q=dahua-bullet")).data.items).toHaveLength(1);
        expect((await list("?source=product&q=-2-800")).data.items).toHaveLength(1);
        // Listing twice adds nothing: a file has one row, found again by its address.
        expect((await list()).data.count).toBe(3);
        const one = await api.get(`/admin/media/${first.id}`, { headers: seo.headers, ...ok });
        expect(one.status).toBe(200);
        expect(one.data.item.used_in).toHaveLength(1);
        expect(
          (await api.get("/admin/media/med_missing", { headers: seo.headers, ...ok })).status,
        ).toBe(404);
      });

      it("lists brand logos and banner images with where they are used, and refuses to delete them", async () => {
        const container = getContainer();
        await container.resolve<BrandModuleService>(BRAND_MODULE).createBrands({
          name: "Hikvision",
          handle: "hikvision",
          logo_url: "https://media.example.test/brands/hikvision.webp",
        });
        await container
          .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
          .createShopSettings({
            key: "home_banners",
            value: {
              lists: [
                {
                  title: { en: "Winter sale" },
                  items: [
                    {
                      image: "https://media.example.test/banners/winter.webp",
                      imageBn: "https://media.example.test/banners/winter-bn.webp",
                      imageMobile: "/brand/banners/winter-m.webp",
                    },
                  ],
                },
              ],
            },
          });
        const items = (await list()).data.items as {
          id: string;
          url: string;
          source: string;
          used_in: { type: string; title: string }[];
        }[];
        const by = (suffix: string) => items.find((i) => i.url.endsWith(suffix))!;
        expect(by("hikvision.webp")).toMatchObject({
          source: "logo",
          used_in: [{ type: "logo", title: "Hikvision" }],
        });
        for (const f of ["winter.webp", "winter-bn.webp", "winter-m.webp"]) {
          expect(by(f).source).toBe("banner");
          expect(by(f).used_in[0]).toMatchObject({ type: "banner" });
          expect(by(f).used_in[0]!.title).toMatch(/^Winter sale/);
        }
        expect((await list("?q=winter+sale")).data.items).toHaveLength(3);
        expect((await list("?source=logo")).data.items).toHaveLength(1);
        const blocked = await api.delete(`/admin/media/${by("hikvision.webp").id}`, {
          headers: seo.headers,
          ...ok,
        });
        expect(blocked.status).toBe(409);
      });

      it("refuses to delete a file any other place uses, and names the place (issue 1970)", async () => {
        const container = getContainer();
        const products = container.resolve(Modules.PRODUCT);
        const brands = container.resolve<BrandModuleService>(BRAND_MODULE);
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const product = await makeProduct("Dome Camera", "dome-camera");
        const [variant] = await products.listProductVariants({ product_id: product.id });
        const category = await products.createProductCategories({
          name: "Cameras",
          metadata: { name_bn: "ক্যামেরা" },
        });
        const brand = await brands.createBrands({ name: "Hikvision", handle: "hikvision" });
        const setting = async (key: string, value: Record<string, unknown>) => {
          const row = await settings.createShopSettings({ key, value });
          return () => settings.deleteShopSettings(row.id);
        };
        const productMetadata = async (metadata: Record<string, unknown>) => {
          await products.updateProducts(product.id, { metadata });
          return () => products.updateProducts(product.id, { metadata: {} });
        };
        const logo = (url: string) => ({ url, width: 512, height: 512 });
        const asProduct = {
          type: "product",
          id: product.id,
          title: "Dome Camera",
          handle: "dome-camera",
        };
        const theme = (id: string, title: string, title_bn: string) => ({
          type: "theme",
          id,
          title,
          title_bn,
        });

        // Each place: puts the address there, and answers how to take it away again.
        const places: [string, object, (url: string) => Promise<() => Promise<unknown>>][] = [
          ...["light", "dark", "footer", "mark"].map((slot): (typeof places)[number] => [
            `live theme, ${slot}`,
            theme("live", "Live theme", "লাইভ থিম"),
            (url) => setting("theme", { logos: { [slot]: logo(url) } }),
          ]),
          [
            "theme draft",
            theme("draft", "Theme draft", "থিমের খসড়া"),
            (url) => setting("theme_draft", { value: { logos: { light: logo(url) } } }),
          ],
          [
            "kept theme version",
            theme("version-2", "Theme v2", "থিম v2"),
            (url) =>
              setting("theme_versions", {
                next: 4,
                items: [
                  { version: 3, value: {} },
                  { version: 2, value: { logos: { mark: logo(url) } } },
                ],
              }),
          ],
          [
            "payment method",
            { type: "payment", id: "bkash", title: "bKash", title_bn: "বিকাশ" },
            (url) =>
              setting("payments", {
                methods: [{ code: "bkash", name: { en: "bKash", bn: "বিকাশ" }, logo: logo(url) }],
              }),
          ],
          ["product sharing image", asProduct, (url) => productMetadata({ og_image: url })],
          [
            "product sharing image, with every slash encoded",
            asProduct,
            (url) => productMetadata({ og_image: encodeURIComponent(url) }),
          ],
          [
            "product sharing image, through the shop's picture resizer",
            asProduct,
            (url) =>
              productMetadata({ og_image: `/_next/image?url=${encodeURIComponent(url)}&w=640` }),
          ],
          ["product 360 photo", asProduct, (url) => productMetadata({ view_360: ["x", url] })],
          [
            "product spec PDF",
            asProduct,
            // An address with a query is the same file.
            (url) => productMetadata({ spec_pdf: `${url}?v=2` }),
          ],
          [
            "variant thumbnail",
            asProduct,
            async (url) => {
              await products.updateProductVariants(variant!.id, { thumbnail: url });
              return () => products.updateProductVariants(variant!.id, { thumbnail: null });
            },
          ],
          [
            "category sharing image",
            {
              type: "category",
              id: category.id,
              title: "Cameras",
              title_bn: "ক্যামেরা",
              handle: "cameras",
            },
            async (url) => {
              await products.updateProductCategories(category.id, {
                metadata: { name_bn: "ক্যামেরা", og_image: url },
              });
              return () => products.updateProductCategories(category.id, { metadata: {} });
            },
          ],
          [
            "brand sharing image",
            { type: "brand", id: brand.id, title: "Hikvision", handle: "hikvision" },
            async (url) => {
              await brands.updateBrands({ id: brand.id, content: { og_image: url } });
              return () => brands.updateBrands({ id: brand.id, content: null });
            },
          ],
        ];

        for (const [place, ref, use] of places) {
          const [item] = (await upload([file("a.png", PNG)])).data.items as {
            id: string;
            url: string;
          }[];
          const remove = () =>
            api.delete(`/admin/media/${item!.id}`, { headers: seo.headers, ...ok });
          const free = await use(item!.url);
          const blocked = await remove();
          expect({ place, status: blocked.status, used_in: blocked.data.used_in }).toEqual({
            place,
            status: 409,
            used_in: [ref],
          });
          await free();
          expect({ place, status: (await remove()).status }).toEqual({ place, status: 200 });
        }
      });

      it("finds the products that use a file when spaces stand around its address (issue 1970)", async () => {
        const container = getContainer();
        const products = container.resolve(Modules.PRODUCT);
        const product = await makeProduct("Dome Camera", "dome-camera");
        const [variant] = await products.listProductVariants({ product_id: product.id });
        // Not a library upload: known by its whole address.
        const url = "https://photos.example.test/dome.jpg";
        const uses = async () =>
          (await readProductMedia(container, { names: [url] })).map((h) => h.url.trim());
        expect(await uses()).not.toContain(url);
        for (const typed of [` ${url} `, `\n${url}\t`, `\u00a0${url}`]) {
          await products.updateProductVariants(variant!.id, { thumbnail: typed });
          expect([typed, await uses()]).toEqual([typed, expect.arrayContaining([url])]);
          await products.updateProductVariants(variant!.id, { thumbnail: null });
          await products.updateProducts(product.id, { metadata: { og_image: typed } });
          expect([typed, await uses()]).toEqual([typed, expect.arrayContaining([url])]);
          await products.updateProducts(product.id, { metadata: {} });
        }
      });

      it("the list is complete for large catalogues: the oldest of 20,500 files is found and deleted", async () => {
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await pg.raw(
          `insert into media_item (id, url, filename, mime_type, kind, source, created_at)
           select 'med_t' || n, 'https://media.example.test/t/' || n || '.webp', n || '.webp',
             'image/webp', 'image', 'upload', now() - n * interval '1 minute'
           from generate_series(1, 20500) n`,
        );
        const last = await list("?limit=2&offset=20498");
        expect(last.data.count).toBe(20500);
        expect(last.data.items.map((i: { id: string }) => i.id)).toEqual([
          "med_t20499",
          "med_t20500",
        ]);
        const gone = await api.delete("/admin/media/med_t20500", { headers: seo.headers, ...ok });
        expect(gone.status).toBe(200);
      });

      it("picks library images for a product: added after its photos, no duplicates, thumbnail when missing; audited", async () => {
        const product = await makeProduct("Plain Camera", "plain-camera");
        const up = await upload([file("a.png", PNG), file("b.jpg", JPEG)]);
        const [a, b] = up.data.items as { id: string; url: string; filename: string }[];

        const attach = (body: Record<string, unknown>, headers = seo.headers) =>
          api.post("/admin/media/attach", body, { headers, ...ok });
        const first = await attach({ product_id: product.id, media_ids: [a!.id] });
        expect(first.status).toBe(200);
        expect(first.data).toEqual({ product_id: product.id, added: [a!.id] });
        expect(await productImages(product.id)).toEqual({ urls: [a!.url], thumbnail: a!.url });

        // Again with both: the first is skipped, the second goes after it.
        const second = await attach({ product_id: product.id, media_ids: [a!.id, b!.id] });
        expect(second.data.added).toEqual([b!.id]);
        expect((await productImages(product.id)).urls).toEqual([a!.url, b!.url]);
        // Nothing new: no change and no audit entry.
        expect((await attach({ product_id: product.id, media_ids: [b!.id] })).data.added).toEqual(
          [],
        );

        const attached = (await audit()).filter((e) => e.action === "media.attach");
        expect(attached).toHaveLength(2);
        expect(attached[1]).toMatchObject({
          actor_user_id: seo.user.id,
          entity_id: product.id,
          after: { product: "plain-camera", files: ["b.jpg"] },
        });

        // The library now shows where each file is used.
        const items = (await list()).data.items as { id: string; used_in: { id: string }[] }[];
        expect(items.every((i) => i.used_in.map((u) => u.id).includes(product.id))).toBe(true);

        // Unknown product or file, and bad bodies.
        expect((await attach({ product_id: "prod_missing", media_ids: [a!.id] })).status).toBe(404);
        expect((await attach({ product_id: product.id, media_ids: ["med_missing"] })).status).toBe(
          404,
        );
        expect((await attach({ product_id: product.id, media_ids: [] })).status).toBe(400);
        expect((await attach({ product_id: product.id })).status).toBe(400);
      });

      describe("photos added at the same moment are all kept (issue 2480)", () => {
        const A = "https://cdn.example.test/a.png";
        const C = "https://cdn.example.test/c.png";
        let id: string;
        let b: { id: string; url: string };
        let d: { id: string; url: string };
        type Answer = { status: number; data: any }; // eslint-disable-line @typescript-eslint/no-explicit-any
        const attach = (media_id: string): Promise<Answer> =>
          api.post(
            "/admin/media/attach",
            { product_id: id, media_ids: [media_id] },
            { headers: seo.headers, ...ok },
          );
        /** The product page's save: the whole list, made from the product as it is now. */
        const makeSave = async () => {
          const { data } = await api.get(
            `/admin/products/${id}?fields=id,updated_at,images.id,images.url`,
            { headers: seo.headers },
          );
          const { updated_at, images } = data.product;
          return (): Promise<Answer> =>
            api.post(
              `/admin/products/${id}`,
              {
                images: [...images, { url: C }],
                additional_data: { expected_updated_at: updated_at },
              },
              { headers: seo.headers, ...ok },
            );
        };

        const versionOf = async (product: string): Promise<string> =>
          (await api.get(`/admin/products/${product}?fields=updated_at`, { headers: seo.headers }))
            .data.product.updated_at;
        /** A save of the first photo and one more, by default `b`. */
        const savePhotos = (additional_data: object, url = b.url): Promise<Answer> =>
          api.post(
            `/admin/products/${id}`,
            { images: [{ url: A }, { url }], additional_data },
            { headers: seo.headers, ...ok },
          );

        beforeEach(async () => {
          id = (await makeProduct("Busy Camera", "busy-camera", [A])).id;
          [b, d] = (await upload([file("b.png", PNG), file("d.jpg", JPEG)])).data.items;
        });

        it("two adds from the library", async () => {
          const adds = await afterPhotoRead(
            getContainer(),
            id,
            () => attach(b.id),
            () => attach(d.id),
          );
          expect(adds.map((r) => r.status)).toEqual([200, 200]);
          expect((await productImages(id)).urls).toEqual([A, b.url, d.url]);
        });

        it("two adds, after a background job read the product: the first add still goes first", async () => {
          const job = () =>
            getContainer()
              .resolve(Modules.PRODUCT)
              .listProducts({ id }, { select: ["id"], relations: ["categories"] });
          const adds = await afterPhotoRead(
            getContainer(),
            id,
            async () => {
              await job();
              return attach(b.id);
            },
            () => attach(d.id),
          );
          expect(adds.map((r) => r.status)).toEqual([200, 200]);
          expect((await productImages(id)).urls).toEqual([A, b.url, d.url]);
        });

        it("an add, and a save of the product's photos: the save is refused, not lost", async () => {
          const save = await makeSave();
          const [added, saved] = await afterPhotoRead(getContainer(), id, () => attach(b.id), save);
          expect([added.status, saved.status, saved.data.code]).toEqual([
            200,
            409,
            "product_changed",
          ]);
          expect((await productImages(id)).urls).toEqual([A, b.url]);
          // Loaded again, it goes through.
          expect((await (await makeSave())()).status).toBe(200);
          expect((await productImages(id)).urls).toEqual([A, b.url, C]);
        });

        it("an add, and Medusa's batch of product saves: the batch comes after the add", async () => {
          const owner = await staffUser(getContainer(), "owner");
          const [added, saved] = await afterPhotoRead(
            getContainer(),
            id,
            () => attach(b.id),
            (): Promise<Answer> =>
              api.post(
                "/admin/products/batch",
                { update: [{ id, images: [{ url: C }] }] },
                { headers: owner.headers, ...ok },
              ),
          );
          expect([added.status, saved.status]).toEqual([200, 200]);
          // It sends no version: its own list counts.
          expect((await productImages(id)).urls).toEqual([C]);
        });

        it("a save made from the photos before an add, or before a save without a version, is refused", async () => {
          const beforeAdd = await makeSave();
          expect((await attach(b.id)).status).toBe(200);
          expect((await beforeAdd()).status).toBe(409);
          const beforeSave = await makeSave();
          const plain = await api.post(
            `/admin/products/${id}`,
            { images: [{ url: A }, { url: d.url }] },
            { headers: seo.headers, ...ok },
          );
          expect(plain.status).toBe(200);
          expect((await beforeSave()).status).toBe(409);
          expect((await productImages(id)).urls).toEqual([A, d.url]);
        });

        it.each([
          ["an add from the library", () => attach(b.id)],
          ["a save without a version", () => savePhotos({})],
          [
            "a save with a version",
            async () => savePhotos({ expected_updated_at: await versionOf(id) }),
          ],
          [
            "Medusa's batch",
            async () =>
              api.post(
                "/admin/products/batch",
                { update: [{ id, images: [{ url: A }, { url: b.url }] }] },
                { headers: (await staffUser(getContainer(), "owner")).headers, ...ok },
              ),
          ],
        ] as [string, () => Promise<Answer>][])(
          "%s: who read the product just before the photos were written is refused",
          async (_, change) => {
            const [changed, old] = await beforePhotoWrite(getContainer(), change, makeSave);
            expect(changed.status).toBe(200);
            const refused = await old();
            expect([refused.status, refused.data.code]).toEqual([409, "product_changed"]);
            expect((await productImages(id)).urls).toEqual([A, b.url]);
            // Loaded again, it goes through.
            expect((await (await makeSave())()).status).toBe(200);
          },
        );

        it("a batch gives two products the same photo at once (issue 2489)", async () => {
          const other = (await makeProduct("Second Camera", "second-camera", [A])).id;
          const images = [{ url: A }, { url: b.url }];
          const from = Date.now();
          const res = await api.post(
            "/admin/products/batch",
            { update: [id, other].map((product) => ({ id: product, images })) },
            { headers: (await staffUser(getContainer(), "owner")).headers, ...ok },
          );
          expect(res.status).toBe(200);
          for (const product of [id, other]) {
            expect((await productImages(product)).urls).toEqual([A, b.url]);
          }
          // A lock that is waited for costs 3 seconds.
          expect(Date.now() - from).toBeLessThan(3000);
        });

        it("one person saves again and again with the version of the last answer", async () => {
          let expected_updated_at = await versionOf(id);
          for (const url of [b.url, C, d.url]) {
            const saved = await savePhotos({ expected_updated_at }, url);
            expect(saved.status).toBe(200);
            expect(saved.data.product.updated_at > expected_updated_at).toBe(true);
            expected_updated_at = saved.data.product.updated_at;
            expect(await versionOf(id)).toBe(expected_updated_at);
          }
          // Without photos.
          const named = await api.post(
            `/admin/products/${id}`,
            { title: "Busy Camera 2", additional_data: { expected_updated_at } },
            { headers: seo.headers, ...ok },
          );
          expect(named.status).toBe(200);
          expect(await versionOf(id)).toBe(named.data.product.updated_at);
        });

        it("a batch whose prices fail keeps the photos it wrote: a colleague is refused (issue 2489)", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          const beforeBatch = await makeSave();
          const { data } = await api.get(`/admin/products/${id}?fields=variants.id`, { headers });
          const [variant] = data.product.variants;
          const prices = jest
            .spyOn(getContainer().resolve(Modules.PRICING), "upsertPriceSets")
            .mockRejectedValueOnce(new Error("No prices"));
          const [failed, during] = await beforePhotoWrite(
            getContainer(),
            (): Promise<Answer> =>
              api.post(
                "/admin/products/batch",
                {
                  update: [
                    {
                      id,
                      images: [{ url: A }, { url: b.url }],
                      variants: [
                        {
                          id: variant.id,
                          prices: [{ currency_code: "bdt", amount: 900 }],
                        },
                      ],
                    },
                  ],
                },
                { headers, ...ok },
              ),
            makeSave,
          );
          prices.mockRestore();
          expect(failed.status).toBe(500);
          await getContainer()
            .resolve(Modules.LOCKING)
            .execute(`product-photos:${id}`, async () => {});
          expect((await productImages(id)).urls).toEqual([A, b.url]);
          expect([(await beforeBatch()).status, (await during()).status]).toEqual([409, 409]);
          expect((await productImages(id)).urls).toEqual([A, b.url]);
        });

        it("a batch that fails after it wrote photos: they stay (Medusa), so a colleague is refused", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          const colleague = await makeSave();
          const products = getContainer().resolve(Modules.PRODUCT);
          // The new product of the batch fails once the other one has its photos.
          const spy = jest.spyOn(products, "createProducts").mockImplementationOnce(async () => {
            while (!(await productImages(id)).urls.includes(b.url)) {
              await new Promise((r) => setTimeout(r, 50));
            }
            await new Promise((r) => setTimeout(r, 300));
            throw new Error("No new product");
          });
          const failed = await api.post(
            "/admin/products/batch",
            {
              create: [{ title: "New", options: [{ title: "Size", values: ["S"] }] }],
              update: [{ id, images: [{ url: A }, { url: b.url }] }],
            },
            { headers, ...ok },
          );
          spy.mockRestore();
          expect(failed.status).toBeGreaterThanOrEqual(400);
          expect((await productImages(id)).urls).toEqual([A, b.url]);
          expect((await colleague()).status).toBe(409);
          expect((await productImages(id)).urls).toEqual([A, b.url]);
        });

        it("a save without a version that fails is no change for a colleague", async () => {
          const { headers } = await staffUser(getContainer(), "owner");
          const colleague = await makeSave();
          const failing = { images: [{ url: d.url }], additional_data: { brand_id: "brand_none" } };
          const one = await api.post(`/admin/products/${id}`, failing, { headers, ...ok });
          const batch = await api.post(
            "/admin/products/batch",
            {
              update: [
                { id, images: failing.images },
                { id: "prod_none", title: "None" },
              ],
            },
            { headers, ...ok },
          );
          expect([one.status, batch.status]).toEqual([400, 404]);
          // Put back before the lock is free.
          await getContainer()
            .resolve(Modules.LOCKING)
            .execute(`product-photos:${id}`, async () => {});
          expect((await colleague()).status).toBe(200);
          expect((await productImages(id)).urls).toEqual([A, C]);
        });

        describe("a file is deleted from the library (issue 2489)", () => {
          const remove = (media_id: string): Promise<Answer> =>
            api.delete(`/admin/media/${media_id}`, { headers: seo.headers, ...ok });
          const inLibrary = async () =>
            (await api.get(`/admin/media/${b.id}`, { headers: seo.headers, ...ok })).status === 200;
          const create = async (): Promise<Answer> =>
            api.post(
              "/admin/products",
              {
                title: "New Camera",
                options: [{ title: "Size", values: ["S"] }],
                images: [{ url: b.url }],
              },
              { headers: (await staffUser(getContainer(), "owner")).headers, ...ok },
            );
          const batch = async (): Promise<Answer> =>
            api.post(
              "/admin/products/batch",
              { update: [{ id, images: [{ url: A }, { url: b.url }] }] },
              { headers: (await staffUser(getContainer(), "owner")).headers, ...ok },
            );
          const ways: [string, () => Promise<Answer>, string][] = [
            ["an add from the library", () => attach(b.id), PHOTO_DELETED_MESSAGE],
            ["a save", () => savePhotos({}), PHOTO_DELETED_MESSAGE],
            ["a batch", batch, PHOTO_DELETED_MESSAGE],
            ["a new product", create, PHOTO_DELETED_MESSAGE],
          ];

          it.each(ways)(
            "%s between the look and the delete is refused",
            async (_, add, message) => {
              const media = getContainer().resolve<MediaModuleService>(MEDIA_MODULE);
              const write = media.deleteMediaItems.bind(media) as (
                ...a: unknown[]
              ) => Promise<void>;
              let added!: Promise<Answer>;
              const spy = jest
                .spyOn(media, "deleteMediaItems")
                .mockImplementationOnce(async (...args: unknown[]) => {
                  added = add();
                  await Promise.race([added, new Promise((r) => setTimeout(r, 1000))]);
                  return write(...args);
                });
              const deleted = await remove(b.id);
              spy.mockRestore();
              const refused = await added;
              expect(deleted.status).toBe(200);
              expect(refused.status).toBeGreaterThanOrEqual(400);
              expect([refused.data.code, refused.data.message]).toEqual(["photo_deleted", message]);
              expect((await productImages(id)).urls).toEqual([A]);
            },
          );

          it("a save under way: the delete waits, and says so when that takes too long", async () => {
            const [saved, deleted] = await beforePhotoWrite(
              getContainer(),
              () => savePhotos({}),
              () => remove(b.id),
            );
            expect(saved.status).toBe(200);
            expect([deleted.status, deleted.data.message]).toEqual([409, FILE_BUSY_MESSAGE]);
            // Done: it is in use.
            expect((await remove(b.id)).data.used_in).toHaveLength(1);
            expect(await inLibrary()).toBe(true);
          });

          it("a file that somebody else uses: new photos are refused with that reason, the others saved", async () => {
            const key = `media-file:${usageKey(b.url)}`;
            await getContainer()
              .resolve(Modules.LOCKING)
              .execute(key, async () => {
                for (const add of [() => attach(b.id), () => savePhotos({}), batch, create]) {
                  const busy = await add();
                  expect([busy.status, busy.data.code, busy.data.message]).toEqual([
                    409,
                    "photo_file_busy",
                    PHOTO_FILE_BUSY_MESSAGE,
                  ]);
                }
                expect((await productImages(id)).urls).toEqual([A]);
                // The same file on a product that has it already: nobody can delete it.
                await getContainer()
                  .resolve(Modules.PRODUCT)
                  .updateProducts(id, { images: [{ url: A }, { url: b.url }] });
                expect((await savePhotos({})).status).toBe(200);
                expect((await batch()).status).toBe(200);
                // A batch: the product that does not have it is still refused.
                expect((await create()).status).toBe(409);
              });
            expect((await create()).status).toBe(200);
          });

          it("a product that has a deleted photo already can still be saved", async () => {
            const gone = b.url.replace(/media-.{8}/, "media-00000000");
            await getContainer()
              .resolve(Modules.PRODUCT)
              .updateProducts(id, { images: [{ url: A }, { url: gone }] });
            expect((await savePhotos({}, gone)).status).toBe(200);
            expect((await savePhotos({}, b.url)).status).toBe(200);
            // Taken off: it does not come back.
            const back = await savePhotos({}, gone);
            expect([back.status, back.data.message]).toEqual([409, PHOTO_DELETED_MESSAGE]);
          });
        });

        describe("a save of photos and prices takes both locks (issue 2480)", () => {
          let variant: string;
          let owner: Record<string, string>;
          const locking = () => getContainer().resolve(Modules.LOCKING);
          const photoKey = () => `product-photos:${id}`;
          /** Nobody holds them: each can be taken at once. */
          const free = async (...keys: string[]) => {
            for (const key of keys) await locking().execute(key, async () => {}, { timeout: 1 });
          };
          const save = (body: object): Promise<Answer> =>
            api.post(
              `/admin/products/${id}`,
              {
                variants: [{ id: variant, prices: [{ currency_code: "bdt", amount: 900 }] }],
                ...body,
              },
              { headers: owner, ...ok },
            );

          beforeEach(async () => {
            owner = (await staffUser(getContainer(), "owner")).headers;
            const { data } = await api.get(`/admin/products/${id}?fields=variants.id`, {
              headers: owner,
            });
            variant = data.product.variants[0].id;
          });

          it("a save that fails, or is refused for its version, gives both back", async () => {
            const images = [{ url: C }];
            const failed = await save({ images, additional_data: { brand_id: "brand_missing" } });
            expect(failed.status).toBe(400);
            await free(priceLockKey(variant), photoKey());
            const expected_updated_at = "2020-01-01T00:00:00.000Z";
            const old = await save({ images, additional_data: { expected_updated_at } });
            expect([old.status, old.data.code]).toEqual([409, "product_changed"]);
            await free(priceLockKey(variant), photoKey());
            expect((await productImages(id)).urls).toEqual([A]);
          });

          it("the photos busy: refused, nothing saved, and the prices are free again", async () => {
            await locking().execute(photoKey(), async () => {
              const busy = await save({ title: "Renamed", images: [{ url: C }] });
              expect([busy.status, busy.data.message]).toEqual([409, PHOTOS_BUSY_MESSAGE]);
              await free(priceLockKey(variant));
              // A batch: not its other products either.
              const batch = await api.post(
                "/admin/products/batch",
                {
                  create: [{ title: "New", options: [{ title: "Size", values: ["S"] }] }],
                  update: [{ id, title: "Renamed", images: [{ url: C }] }],
                },
                { headers: owner, ...ok },
              );
              expect([batch.status, batch.data.message]).toEqual([409, PHOTOS_BUSY_MESSAGE]);
            });
            const { data } = await api.get("/admin/products?fields=title&limit=100", {
              headers: owner,
            });
            const titles = data.products.map((p: { title: string }) => p.title);
            expect(titles).toContain("Busy Camera");
            expect(titles).not.toContain("Renamed");
            expect(titles).not.toContain("New");
          });

          it("saves of photos, of prices and of both at once all come to an end", async () => {
            const both = { images: [{ url: A }, { url: C }] };
            const answers = await Promise.all([
              save(both),
              attach(b.id),
              save({}),
              api.post(
                "/admin/products/batch",
                {
                  update: [
                    {
                      id,
                      ...both,
                      variants: [{ id: variant, prices: [{ currency_code: "bdt", amount: 800 }] }],
                    },
                  ],
                },
                { headers: owner, ...ok },
              ),
              attach(d.id),
            ]);
            expect(answers.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
            await free(priceLockKey(variant), photoKey());
          });
        });

        it("another photo write that takes too long: 409 with the reason, nothing added", async () => {
          await getContainer()
            .resolve(Modules.LOCKING)
            .execute(`product-photos:${id}`, async () => {
              const busy = await attach(b.id);
              expect([busy.status, busy.data.message]).toEqual([409, PHOTOS_BUSY_MESSAGE]);
              const save = await (await makeSave())();
              expect([save.status, save.data.message]).toEqual([409, PHOTOS_BUSY_MESSAGE]);
              // A save without photos does not wait.
              const title = await api.post(
                `/admin/products/${id}`,
                { title: "Renamed" },
                { headers: seo.headers, ...ok },
              );
              expect(title.status).toBe(200);
            });
          expect((await productImages(id)).urls).toEqual([A]);
        });
      });

      it("delete is blocked while a file is in use, and works once it is free: file and row gone, audited", async () => {
        const product = await makeProduct("Used Camera", "used-camera");
        const {
          items: [item],
        } = (await upload([file("used.png", PNG)])).data as {
          items: { id: string; file_key: string }[];
        };
        await api.post(
          "/admin/media/attach",
          { product_id: product.id, media_ids: [item!.id] },
          { headers: seo.headers, ...ok },
        );

        const blocked = await api.delete(`/admin/media/${item!.id}`, {
          headers: seo.headers,
          ...ok,
        });
        expect(blocked.status).toBe(409);
        expect(blocked.data.message).toMatch(/used in 1 place/);
        expect(blocked.data.used_in).toEqual([
          { type: "product", id: product.id, title: "Used Camera", handle: "used-camera" },
        ]);
        expect((await list()).data.count).toBe(1);
        const files = getContainer().resolve(Modules.FILE);
        expect((await files.getAsBuffer(item!.file_key)).equals(PNG)).toBe(true);

        // The product lets go of the photo (Medusa's own editor does this) and the delete goes through.
        await getContainer()
          .resolve(Modules.PRODUCT)
          .updateProducts(product.id, { images: [], thumbnail: null });
        const done = await api.delete(`/admin/media/${item!.id}`, { headers: seo.headers, ...ok });
        expect(done.status).toBe(200);
        expect(done.data).toEqual({ id: item!.id, object: "media", deleted: true });
        expect((await list()).data.count).toBe(0);
        await expect(files.getAsBuffer(item!.file_key)).rejects.toThrow();
        expect(
          (await api.delete(`/admin/media/${item!.id}`, { headers: seo.headers, ...ok })).status,
        ).toBe(404);

        const deleted = (await audit()).filter((e) => e.action === "media.delete");
        expect(deleted).toHaveLength(1);
        expect(deleted[0]).toMatchObject({
          entity_id: item!.id,
          before: { filename: "used.png", mime_type: "image/png" },
        });
      });

      it("edits the alt text (English and Bangla) and tags only; audited", async () => {
        const {
          items: [item],
        } = (await upload([file("edit.webp", WEBP)])).data as { items: { id: string }[] };
        const edit = (body: Record<string, unknown>) =>
          api.post(`/admin/media/${item!.id}`, body, { headers: seo.headers, ...ok });
        const res = await edit({
          alt: { en: " Rack ", bn: "র‍্যাক" },
          tags: ["rack", "RACK", "nvr"],
        });
        expect(res.status).toBe(200);
        expect(res.data.item).toMatchObject({
          filename: "edit.webp",
          alt: { en: "Rack", bn: "র‍্যাক" },
          tags: ["rack", "nvr"],
        });
        expect((await list("?q=র‍্যাক")).data.items).toHaveLength(1);
        // Nothing else can be changed through it.
        expect((await edit({})).status).toBe(400);
        expect((await edit({ url: "https://evil.example.test/x.png" })).status).toBe(400);
        expect((await edit({ filename: "../x.png" })).status).toBe(400);
        const updates = (await audit()).filter((e) => e.action === "media.update");
        expect(updates).toHaveLength(1);
        expect(updates[0]).toMatchObject({
          entity_id: item!.id,
          before: { filename: "edit.webp", alt: null },
          after: { filename: "edit.webp", alt: { en: "Rack", bn: "র‍্যাক" }, tags: ["rack", "nvr"] },
        });
      });

      it("removing one language of the alt text removes it, and keeps the other", async () => {
        const {
          items: [item],
        } = (await upload([file("one-language.webp", WEBP)])).data as { items: { id: string }[] };
        const edit = (body: Record<string, unknown>) =>
          api.post(`/admin/media/${item!.id}`, body, { headers: seo.headers, ...ok });
        await edit({ alt: { en: "Rack", bn: "র‍্যাক" }, tags: ["rack"] });
        const res = await edit({ alt: { en: "Rack", bn: "" } });
        expect(res.status).toBe(200);
        expect(res.data.item).toMatchObject({ alt: { en: "Rack" }, tags: ["rack"] });
        expect(res.data.item.alt).toEqual({ en: "Rack" });
        expect((await edit({ alt: { bn: "র‍্যাক" } })).data.item.alt).toEqual({ bn: "র‍্যাক" });
        // Tags alone leave the alt text; nothing in both languages clears it.
        expect((await edit({ tags: [] })).data.item.alt).toEqual({ bn: "র‍্যাক" });
        expect((await edit({ alt: {} })).data.item.alt).toBeNull();
      });

      it("roles: Content & SEO, Writer, Manager and Owner write; the rest only view; no session gets nothing", async () => {
        const container = getContainer();
        const product = await makeProduct("Role Camera", "role-camera");
        for (const role of ["content_seo", "writer", "manager", "owner"]) {
          const u = await staffUser(container, role);
          const res = await upload([file(`${role}.png`, PNG)], u.headers);
          expect({ role, status: res.status }).toEqual({ role, status: 201 });
          const id = res.data.items[0].id as string;
          expect(
            (
              await api.post(
                "/admin/media/attach",
                { product_id: product.id, media_ids: [id] },
                { headers: u.headers, ...ok },
              )
            ).status,
          ).toBe(200);
          expect(
            (await api.post(`/admin/media/${id}`, { tags: ["x"] }, { headers: u.headers, ...ok }))
              .status,
          ).toBe(200);
        }
        const anyItem = (await list()).data.items[0].id as string;
        for (const role of [
          "order_manager",
          "sales_showroom",
          "warehouse_stock",
          "accounts",
          "support_readonly",
          "developer",
        ]) {
          const u = await staffUser(container, role);
          expect([role, (await list("", u.headers)).status]).toEqual([role, 200]);
          expect([
            role,
            (await api.get(`/admin/media/${anyItem}`, { headers: u.headers, ...ok })).status,
          ]).toEqual([role, 200]);
          const writes = [
            api.post(
              "/admin/media",
              { files: [file("x.png", PNG)] },
              { headers: u.headers, ...ok },
            ),
            api.post(`/admin/media/${anyItem}`, { tags: ["x"] }, { headers: u.headers, ...ok }),
            api.delete(`/admin/media/${anyItem}`, { headers: u.headers, ...ok }),
            api.post(
              "/admin/media/attach",
              { product_id: product.id, media_ids: [anyItem] },
              { headers: u.headers, ...ok },
            ),
          ];
          expect([role, (await Promise.all(writes)).map((r) => r.status)]).toEqual([
            role,
            [403, 403, 403, 403],
          ]);
        }
        // A staff account with no role at all.
        const nobody = await staffUser(container);
        expect((await list("", nobody.headers)).status).toBe(403);
        expect((await api.get("/admin/media", ok)).status).toBe(401);
        expect((await api.post("/admin/media", { files: [file("x.png", PNG)] }, ok)).status).toBe(
          401,
        );
        // Nothing the view-only roles tried was stored.
        expect((await list()).data.count).toBe(4);
      });

      it("PDF documents: checked by their bytes, stored, listed as documents; bad or oversized PDFs refused", async () => {
        const res = await upload([
          file("DS-2CD2143G2 datasheet.pdf", pdf(), { alt: { en: "ignored" } }),
        ]);
        expect(res.status).toBe(201);
        const [doc] = res.data.items as {
          id: string;
          file_key: string;
          filename: string;
          mime_type: string;
          kind: string;
          alt: unknown;
          size_bytes: number;
        }[];
        expect(doc).toMatchObject({
          filename: "DS-2CD2143G2 datasheet.pdf",
          mime_type: "application/pdf",
          kind: "document",
          alt: null,
          size_bytes: pdf().length,
        });
        expect(doc!.file_key).toMatch(/media-[0-9a-f-]{36}\.pdf$/);
        const files = getContainer().resolve(Modules.FILE);
        expect((await files.getAsBuffer(doc!.file_key)).equals(pdf())).toBe(true);
        expect((await list("?kind=document")).data.items).toHaveLength(1);
        expect((await list("?kind=image")).data.items).toHaveLength(0);
        expect((await list("?q=datasheet")).data.items).toHaveLength(1);

        // Not a usable PDF: wrong start (a polyglot), cut off, or active content. Nothing stored.
        const bad: [string, Buffer][] = [
          ["a.pdf", Buffer.from("<html>" + pdf().toString("latin1"), "latin1")],
          ["b.pdf", Buffer.from(pdf().toString("latin1").replace("%%EOF\n", ""), "latin1")],
          ["c.pdf", pdf("2 0 obj\n<< /S /JavaScript /JS (app.alert(1)) >>\nendobj\n")],
          ["d.pdf", pdf("3 0 obj\n<< /S /Launch /F (cmd.exe) >>\nendobj\n")],
          ["e.pdf", pdf("4 0 obj\n<< /Type /EmbeddedFile >>\nendobj\n")],
          ["f.pdf", Buffer.from("%PDF-1.4\n%%EOF\n", "latin1")],
        ];
        for (const [name, bytes] of bad) {
          const r = await upload([file(name, bytes)]);
          expect({ name, status: r.status }).toEqual({ name, status: 400 });
        }
        // Plain text that only contains "JSON" is fine: the check wants the /JS name, not a prefix.
        expect(
          (await upload([file("ok.pdf", pdf("5 0 obj\n<< /Note (JSON text) >>\nendobj\n"))]))
            .status,
        ).toBe(201);
        const big = Buffer.concat([pdf(), Buffer.alloc(10 * 1024 * 1024)]);
        const tooBig = await upload([file("big.pdf", big)]);
        expect(tooBig.status).toBe(400);
        expect(tooBig.data.message).toMatch(/10 MB limit/);
        // A request carries at most 20 MB of files: two 10 MB PDFs and a bit more is too much
        // (the body stays under its 30 MB ceiling).
        const ten = () => Buffer.concat([pdf(), Buffer.alloc(10 * 1024 * 1024 - pdf().length)]);
        const three = await upload([
          file("1.pdf", ten()),
          file("2.pdf", ten()),
          file("3.png", Buffer.concat([PNG, Buffer.alloc(1024 * 1024)])),
        ]);
        expect(three.status).toBe(400);
        expect(three.data.message).toMatch(/at most 20 MB/);
        expect((await list("?kind=document")).data.count).toBe(2);
      });

      it("attaches PDFs to a product: from the library only, ordered, audited; delete is blocked while attached", async () => {
        const product = await makeProduct("Doc Camera", "doc-camera");
        const up = await upload([
          file("manual.pdf", pdf()),
          file("warranty.pdf", pdf("9 0 obj\n<< /Note (warranty) >>\nendobj\n")),
          file("photo.png", PNG),
        ]);
        const [manual, warranty, photo] = up.data.items as { id: string; url: string }[];
        const set = (body: unknown, headers = seo.headers) =>
          api.post(`/admin/products/${product.id}/documents`, body, { headers, ...ok });
        const get = (headers = seo.headers) =>
          api.get(`/admin/products/${product.id}/documents`, { headers, ...ok });

        const saved = await set({
          documents: [
            { media_id: warranty!.id, title: { en: " Warranty card ", bn: "ওয়ারেন্টি কার্ড" } },
            { media_id: manual!.id },
          ],
        });
        expect(saved.status).toBe(200);
        expect(saved.data.documents).toEqual([
          {
            media_id: warranty!.id,
            url: warranty!.url,
            title: { en: "Warranty card", bn: "ওয়ারেন্টি কার্ড" },
            size_bytes: expect.any(Number),
          },
          {
            media_id: manual!.id,
            url: manual!.url,
            title: { en: "manual" },
            size_bytes: pdf().length,
          },
        ]);
        expect((await get()).data.documents.map((d: { media_id: string }) => d.media_id)).toEqual([
          warranty!.id,
          manual!.id,
        ]);
        // The product's metadata carries them, where the storefront reads them.
        const p = await getContainer()
          .resolve(Modules.PRODUCT)
          .retrieveProduct(product.id, { select: ["id", "metadata"] });
        expect((p.metadata as { documents: unknown[] }).documents).toHaveLength(2);

        // The library shows where they are used, and refuses to delete an attached file.
        const items = (await list("?kind=document")).data.items as {
          id: string;
          used_in: { id: string }[];
        }[];
        expect(items.find((i) => i.id === manual!.id)!.used_in.map((u) => u.id)).toEqual([
          product.id,
        ]);
        const blocked = await api.delete(`/admin/media/${manual!.id}`, {
          headers: seo.headers,
          ...ok,
        });
        expect(blocked.status).toBe(409);

        // The server decides what can be attached: not an image, not an unknown file, no repeats,
        // no address from the request, at most ten.
        expect((await set({ documents: [{ media_id: photo!.id }] })).status).toBe(400);
        expect((await set({ documents: [{ media_id: "med_missing" }] })).status).toBe(404);
        expect(
          (await set({ documents: [{ media_id: manual!.id }, { media_id: manual!.id }] })).status,
        ).toBe(400);
        expect(
          (
            await set({
              documents: [{ media_id: manual!.id, url: "https://evil.example.test/x.pdf" }],
            })
          ).status,
        ).toBe(400);
        expect(
          (await set({ documents: Array.from({ length: 11 }, () => ({ media_id: manual!.id })) }))
            .status,
        ).toBe(400);
        expect((await set({})).status).toBe(400);
        expect(
          (
            await api.post(
              "/admin/products/prod_missing/documents",
              { documents: [] },
              { headers: seo.headers, ...ok },
            )
          ).status,
        ).toBe(404);

        // Audited with titles and addresses; roles; then clear and delete.
        const entries = (await audit()).filter((e) => e.action === "product.documents.update");
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          actor_user_id: seo.user.id,
          entity_id: product.id,
          before: { documents: null },
        });
        const dev = await staffUser(getContainer(), "developer");
        expect((await get(dev.headers)).status).toBe(200);
        expect((await set({ documents: [] }, dev.headers)).status).toBe(403);
        const readonly = await staffUser(getContainer(), "support_readonly");
        expect((await set({ documents: [] }, readonly.headers)).status).toBe(403);
        const writer = await staffUser(getContainer(), "writer");
        expect((await set({ documents: [{ media_id: manual!.id }] }, writer.headers)).status).toBe(
          200,
        );

        expect((await set({ documents: [] })).data.documents).toEqual([]);
        expect((await get()).data.documents).toEqual([]);
        const gone = await api.delete(`/admin/media/${manual!.id}`, {
          headers: seo.headers,
          ...ok,
        });
        expect(gone.status).toBe(200);
      });

      it("takes writes from the admin as JSON only: a form post is refused", async () => {
        const res = await api.post("/admin/media", "files=1", {
          headers: { ...seo.headers, "content-type": "application/x-www-form-urlencoded" },
          ...ok,
        });
        expect(res.status).toBe(415);
      });
    });
  },
});
