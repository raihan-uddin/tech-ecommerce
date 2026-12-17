import { Modules } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { BRAND_MODULE } from "../../src/modules/brand";
import type BrandModuleService from "../../src/modules/brand/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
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
          (await upload(Array.from({ length: 21 }, (_, i) => file(`${i}.png`, PNG)))).status,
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
