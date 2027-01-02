import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { BAD_HANDLE } from "../../src/lib/category-handle";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("brands admin and the product brand (#299)", () => {
      let owner: { headers: Record<string, string>; user: { id: string } };
      let productId: string;

      beforeEach(async () => {
        const container = getContainer();
        await seedRoles(container);
        owner = await staffUser(container, "owner");
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "PoE switch 8 port",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 4000 }],
                  },
                ],
              },
            ],
          },
        });
        productId = result[0]!.id;
      });

      const post = (path: string, body: object, h = owner.headers) =>
        api.post(path, body, { headers: h, ...ok });
      const get = (path: string, h = owner.headers) => api.get(path, { headers: h, ...ok });

      it("a category's handle is one part of a page address, like a brand's", async () => {
        const path = "/admin/product-categories";
        const refused = await post(path, { name: "Recorders", handle: "nvr/dvr" });
        expect([refused.status, refused.data.message]).toEqual([400, BAD_HANDLE]);
        const made = await post(path, { name: "NVR / DVR" });
        expect([made.status, made.data.product_category?.handle]).toEqual([200, "nvr-dvr"]);
        const one = `${path}/${made.data.product_category.id}`;
        expect((await post(one, { handle: "a/b" })).status).toBe(400);
        expect((await post(one, { handle: "recorders" })).status).toBe(200);
        expect((await post("/admin/brands", { name: "A", handle: "a/b" })).status).toBe(400);
      });

      it("a category that already has an odd handle can still be edited in the admin's form", async () => {
        const products = getContainer().resolve(Modules.PRODUCT);
        const old = await products.createProductCategories({ name: "Old", handle: "old/one" });
        const path = `/admin/product-categories/${old.id}`;
        // The form sends every field, changed or not.
        const form = {
          name: "Old, renamed",
          handle: "old/one",
          description: "",
          is_active: true,
          is_internal: false,
        };
        const kept = await post(path, form);
        expect([kept.status, kept.data.product_category]).toEqual([
          200,
          expect.objectContaining({ name: "Old, renamed", handle: "old/one" }),
        ]);
        const refused = await post(path, { ...form, handle: "old/two" });
        expect([refused.status, refused.data.message]).toEqual([400, BAD_HANDLE]);
        expect((await post(path, { ...form, handle: "old-one" })).status).toBe(200);
      });

      it("create, list with search and paging, read, update, delete; audited", async () => {
        const created = await post("/admin/brands", {
          name: "TP-Link",
          description: { en: "Networking", bn: "নেটওয়ার্কিং" },
          website: "https://www.tp-link.com",
          rank: 2,
        });
        expect(created.status).toBe(201);
        expect(created.data.brand).toEqual({
          id: expect.any(String),
          name: "TP-Link",
          handle: "tp-link",
          logo_url: null,
          website: "https://www.tp-link.com",
          is_active: true,
          rank: 2,
          description: { en: "Networking", bn: "নেটওয়ার্কিং" },
          content: null,
        });
        const id = created.data.brand.id;
        await post("/admin/brands", { name: "Dahua", handle: "dahua", rank: 1 });
        await post("/admin/brands", { name: "Hikvision", is_active: false, rank: 1 });

        const list = await get("/admin/brands");
        expect(list.status).toBe(200);
        expect(list.data.count).toBe(3);
        expect(list.data.brands.map((b: { name: string }) => b.name)).toEqual([
          "Dahua",
          "Hikvision", // inactive brands are listed too
          "TP-Link",
        ]);
        const page = await get("/admin/brands?limit=1&offset=1");
        expect(page.data).toMatchObject({ count: 3, brands: [{ name: "Hikvision" }] });
        const search = await get("/admin/brands?q=link");
        expect(search.data.brands.map((b: { handle: string }) => b.handle)).toEqual(["tp-link"]);

        expect((await get(`/admin/brands/${id}`)).data.brand.name).toBe("TP-Link");
        expect((await get("/admin/brands/brand_missing")).status).toBe(404);

        const updated = await post(`/admin/brands/${id}`, { is_active: false, logo_url: null });
        expect(updated.status).toBe(200);
        expect(updated.data.brand).toMatchObject({ name: "TP-Link", is_active: false, rank: 2 });

        const del = await api.delete(`/admin/brands/${id}`, { headers: owner.headers, ...ok });
        expect(del.status).toBe(200);
        expect(del.data).toEqual({ id, object: "brand", deleted: true });
        expect((await get(`/admin/brands/${id}`)).status).toBe(404);

        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const actions = (
          await audit.listAuditEntries({ entity_id: id }, { order: { created_at: "ASC" } })
        ).map((e) => e.action);
        expect(actions).toEqual(["brand.create", "brand.update", "brand.delete"]);
        const [upd] = await audit.listAuditEntries({ entity_id: id, action: "brand.update" });
        expect(upd).toMatchObject({
          actor_user_id: owner.user.id,
          before: { is_active: true },
          after: { is_active: false },
        });
      });

      it("validation errors and duplicates are 400", async () => {
        await post("/admin/brands", { name: "Dahua" });
        expect((await post("/admin/brands", {})).status).toBe(400);
        expect((await post("/admin/brands", { name: "X", handle: "Bad Handle" })).status).toBe(400);
        expect((await post("/admin/brands", { name: "X", website: "not a url" })).status).toBe(400);
        for (const bad of [
          "javascript:alert(1)",
          "JAVASCRIPT:alert(1)",
          "data:text/html;base64,PHNjcmlwdD4=",
          "ftp://example.com/logo.png",
          "//example.com/logo.png",
        ]) {
          expect((await post("/admin/brands", { name: "X", website: bad })).status).toBe(400);
          expect((await post("/admin/brands", { name: "X", logo_url: bad })).status).toBe(400);
        }
        const okUrls = await post("/admin/brands", {
          name: "Imou",
          website: "HTTPS://www.imoulife.com",
          logo_url: "http://cdn.example.com/imou.png",
        });
        expect(okUrls.status).toBe(201);
        expect(
          (await post(`/admin/brands/${okUrls.data.brand.id}`, { logo_url: "javascript:x" }))
            .status,
        ).toBe(400);
        expect((await post("/admin/brands", { name: "X", description: { en: "x" } })).status).toBe(
          400,
        );
        expect((await post("/admin/brands", { name: "X", extra: 1 })).status).toBe(400);
        const dup = await post("/admin/brands", { name: "Dahua" });
        expect(dup.status).toBe(400);
        expect(dup.data.message).toMatch(/already has this name or handle/);
        const other = await post("/admin/brands", { name: "Uniview" });
        expect((await post(`/admin/brands/${other.data.brand.id}`, {})).status).toBe(400);
        expect(
          (await post(`/admin/brands/${other.data.brand.id}`, { handle: "dahua" })).status,
        ).toBe(400);
      });

      it("permissions: view with catalogue.view, write with catalogue.edit only", async () => {
        const container = getContainer();
        const writer = await staffUser(container, "writer"); // catalogue.view + edit_content
        const manager = await staffUser(container, "manager"); // catalogue.edit
        const created = await post("/admin/brands", { name: "Ezviz" }, manager.headers);
        expect(created.status).toBe(201);
        const id = created.data.brand.id;
        expect((await get("/admin/brands", writer.headers)).status).toBe(200);
        expect((await get(`/admin/brands/${id}`, writer.headers)).status).toBe(200);
        expect((await post("/admin/brands", { name: "Nope" }, writer.headers)).status).toBe(403);
        expect((await post(`/admin/brands/${id}`, { rank: 3 }, writer.headers)).status).toBe(403);
        expect(
          (await api.delete(`/admin/brands/${id}`, { headers: writer.headers, ...ok })).status,
        ).toBe(403);
        // Setting a product's brand is a catalogue.edit change, not content.
        expect(
          (
            await post(
              `/admin/products/${productId}`,
              { additional_data: { brand_id: id } },
              writer.headers,
            )
          ).status,
        ).toBe(403);
      });

      it("brand page text (#164): patch, clear, validate, permissions, store read, audit", async () => {
        const created = await post("/admin/brands", {
          name: "Dahua",
          description: { en: "Old intro", bn: "" },
        });
        const id = created.data.brand.id;
        const path = `/admin/brands/${id}/content`;
        const faq = { q: { en: "Warranty?", bn: "" }, a: { en: "Shown on each product.", bn: "" } };

        const first = await post(path, {
          description: { en: "Cameras and recorders.", bn: "ক্যামেরা ও রেকর্ডার।" },
          bottom_heading: { en: "Why Dahua", bn: "" },
          bottom_text: { en: "A wide range.", bn: "" },
          faqs: [faq],
          seo_title: "Dahua price in Bangladesh",
        });
        expect(first.status).toBe(200);
        // Only the keys sent change; "" and [] clear one.
        expect(
          (await post(path, { seo_title: "", seo_description: "Dahua at the shop" })).status,
        ).toBe(200);

        const brand = (await get(`/admin/brands/${id}`)).data.brand;
        expect(brand.description).toEqual({
          en: "Cameras and recorders.",
          bn: "ক্যামেরা ও রেকর্ডার।",
        });
        expect(brand.content).toEqual({
          bottom_heading: { en: "Why Dahua", bn: "" },
          bottom_text: { en: "A wide range.", bn: "" },
          faqs: [faq],
          seo_description: "Dahua at the shop",
          // A cleared key is saved as null: Medusa merges a JSON column on update.
          seo_title: null,
        });

        for (const bad of [
          {},
          { name: "x" },
          { bottom_heading: { en: "Half", bn: "" } },
          { seo_title: "<b>x</b>" },
          { faqs: [{ q: { en: "Q?", bn: "" }, a: { en: "", bn: "" } }] },
        ]) {
          expect((await post(path, bad)).status).toBe(400);
        }
        expect((await post("/admin/brands/brand_missing/content", { seo_title: "x" })).status).toBe(
          404,
        );

        const container = getContainer();
        const writer = await staffUser(container, "writer");
        const seo = await staffUser(container, "content_seo");
        expect((await post(path, { seo_title: "w" }, writer.headers)).status).toBe(403);
        expect((await post(path, { seo_title: "Dahua cameras" }, seo.headers)).status).toBe(200);

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries(
          { entity_id: id, action: "brand.content.update" },
          { order: { created_at: "ASC" } },
        );
        expect(entries).toHaveLength(3);
        expect(entries[1]).toMatchObject({
          actor_user_id: owner.user.id,
          before: { seo_title: "Dahua price in Bangladesh", seo_description: null },
          after: { seo_title: null, seo_description: "Dahua at the shop" },
        });
      });

      it("brand hub extras (#165): partner and genuine ticks, series, pick; validated, audited, store read", async () => {
        const id = (await post("/admin/brands", { name: "Dahua" })).data.brand.id;
        const path = `/admin/brands/${id}/content`;
        // The pick may hold only this brand's products: the PoE switch is made a Dahua product;
        // a second product belongs to another brand.
        await post(`/admin/products/${productId}`, { additional_data: { brand_id: id } });
        const own = (await get(`/admin/products/${productId}`)).data.product.handle as string;
        const other = (await post("/admin/brands", { name: "Uniview" })).data.brand.id;
        const { result } = await createProductsWorkflow(getContainer()).run({
          input: {
            products: [
              {
                title: "Uniview camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                variants: [
                  {
                    title: "Default",
                    options: { Default: "Default" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 3000 }],
                  },
                ],
              },
            ],
          },
        });
        await post(`/admin/products/${result[0]!.id}`, { additional_data: { brand_id: other } });
        const foreign = result[0]!.handle;
        const series = [
          { label: { en: "WizSense", bn: "উইজসেন্স" }, href: "/cctv-camera?attr_series=wizsense" },
        ];
        const saved = await post(path, {
          official_partner: true,
          genuine: true,
          series,
          best_sellers: [own],
        });
        expect(saved.status).toBe(200);
        // Untick one: false is kept as false (the badge shows only for true).
        expect((await post(path, { genuine: false })).status).toBe(200);

        expect((await get(`/admin/brands/${id}`)).data.brand.content).toEqual({
          official_partner: true,
          genuine: false,
          series,
          best_sellers: [own],
        });

        // Another brand's product, or an unknown handle: refused, named in both languages; the
        // saved pick is unchanged.
        const refused = await post(path, { best_sellers: [own, foreign, "no-such-product"] });
        expect(refused.status).toBe(400);
        expect(refused.data.message).toContain(`${foreign}, no-such-product`);
        expect(refused.data.message).toContain("এই ব্র্যান্ডের পণ্য নয়");
        expect(refused.data.message).not.toContain(`${own},`);
        expect((await get(`/admin/brands/${id}`)).data.brand.content.best_sellers).toEqual([own]);

        for (const bad of [
          { official_partner: "yes" },
          { series: [{ label: { en: "X", bn: "" }, href: "https://elsewhere.example" }] },
          { series: [{ label: { en: "", bn: "" }, href: "/search?q=x" }] },
          { best_sellers: ["a", "a"] },
        ]) {
          expect((await post(path, bad)).status).toBe(400);
        }

        const writer = await staffUser(getContainer(), "writer");
        expect((await post(path, { official_partner: false }, writer.headers)).status).toBe(403);

        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries(
          { entity_id: id, action: "brand.content.update" },
          { order: { created_at: "ASC" } },
        );
        expect(entries).toHaveLength(2);
        expect(entries[0]).toMatchObject({
          actor_user_id: owner.user.id,
          before: { official_partner: null, genuine: null, series: null, best_sellers: null },
          after: { official_partner: true, genuine: true, series },
        });
        expect(entries[1]).toMatchObject({ before: { genuine: true }, after: { genuine: false } });
      });

      it("two saves of a brand at the same moment: neither text is lost (issue 394)", async () => {
        const id = (await post("/admin/brands", { name: "Dahua" })).data.brand.id;
        const path = `/admin/brands/${id}`;
        for (let round = 0; round < 10; round++) {
          const { updated_at } = (await get(path)).data.brand;
          // One from the new admin with its version, one from the Medusa admin without.
          const versioned = { seo_title: `Title ${round}`, expected_updated_at: updated_at };
          const answers = await Promise.all([
            post(`${path}/content`, versioned),
            new Promise((r) => setTimeout(r, round % 7)).then(() =>
              post(`${path}/content`, { seo_description: `Text ${round}` }),
            ),
            post(path, { rank: round }),
          ]);
          // The versioned one may come after another: then it is refused, and nothing else is lost.
          const late = answers[0].status === 409;
          expect(answers.map((a) => a.status)).toEqual([late ? 409 : 200, 200, 200]);
          const now = (await get(path)).data.brand;
          expect(now.rank).toBe(round);
          expect(now.content.seo_description).toBe(`Text ${round}`);
          if (!late) expect(now.content.seo_title).toBe(`Title ${round}`);
        }
      });

      it("a save whose audit entry fails is undone, and can be sent again (issue 394)", async () => {
        const id = (await post("/admin/brands", { name: "Dahua" })).data.brand.id;
        const path = `/admin/brands/${id}`;
        await post(`${path}/content`, { seo_title: "Dahua cameras" });
        const { updated_at } = (await get(path)).data.brand;
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const saves = [
          [path, { rank: 7 }],
          [`${path}/content`, { seo_description: "New" }],
        ] as const;
        await pg.raw(
          `alter table audit_entry add constraint t394 check (action not like 'brand.%') not valid`,
        );
        try {
          for (const [to, body] of saves) {
            const failed = await post(to, { ...body, expected_updated_at: updated_at });
            expect(failed.status).toBeGreaterThanOrEqual(500);
            expect((await get(path)).data.brand.updated_at).toBe(updated_at);
          }
        } finally {
          await pg.raw(`alter table audit_entry drop constraint t394`);
        }
        const again = await post(saves[1][0], { ...saves[1][1], expected_updated_at: updated_at });
        expect(again.status).toBe(200);
        expect((await get(path)).data.brand).toMatchObject({
          rank: 0,
          content: { seo_title: "Dahua cameras", seo_description: "New" },
        });
      });

      it("stale-write check (issue 394): a brand's two writes, each from the version as read", async () => {
        const id = (await post("/admin/brands", { name: "Dahua" })).data.brand.id;
        const path = `/admin/brands/${id}`;
        await post(`/admin/products/${productId}`, { additional_data: { brand_id: id } });
        const read = async () => (await get(path)).data.brand;
        const first = await read();
        expect(first).toMatchObject({ product_count: 1, updated_at: expect.any(String) });

        // A refused save gives the claim back: the same version still saves.
        await post("/admin/brands", { name: "Uniview" });
        const taken = await post(path, {
          name: "Uniview",
          expected_updated_at: first.updated_at,
        });
        expect(taken.status).toBe(400);
        expect((await read()).updated_at).toBe(first.updated_at);

        const renamed = await post(path, { rank: 4, expected_updated_at: first.updated_at });
        expect([renamed.status, renamed.data.brand.rank]).toEqual([200, 4]);
        expect(renamed.data.brand.updated_at).not.toBe(first.updated_at);
        expect((await read()).updated_at).toBe(renamed.data.brand.updated_at);

        // The old version: neither write goes through, and nothing of it is kept.
        const late = await post(path, { rank: 9, expected_updated_at: first.updated_at });
        expect([late.status, late.data]).toEqual([
          409,
          expect.objectContaining({
            code: "brand_changed",
            updated_at: renamed.data.brand.updated_at,
          }),
        ]);
        const lateText = await post(`${path}/content`, {
          seo_title: "Late",
          expected_updated_at: first.updated_at,
        });
        expect([lateText.status, lateText.data.code]).toEqual([409, "brand_changed"]);
        expect(await read()).toMatchObject({ rank: 4, content: null });

        // Each answer's version is the next save's, also after a save that changes nothing.
        const text = await post(`${path}/content`, {
          seo_title: "Dahua cameras",
          expected_updated_at: renamed.data.brand.updated_at,
        });
        expect([text.status, text.data.content]).toEqual([200, { seo_title: "Dahua cameras" }]);
        const same = await post(path, { rank: 4, expected_updated_at: text.data.updated_at });
        expect(same.status).toBe(200);
        expect((await read()).updated_at).toBe(same.data.brand.updated_at);

        // Of two sent at once with one version, exactly one is written.
        const both = await Promise.all([
          post(path, { rank: 5, expected_updated_at: same.data.brand.updated_at }),
          post(`${path}/content`, {
            seo_title: "Both",
            expected_updated_at: same.data.brand.updated_at,
          }),
        ]);
        expect(both.map((a) => a.status).sort()).toEqual([200, 409]);

        for (const bad of [
          { expected_updated_at: first.updated_at },
          { rank: 1, expected_updated_at: "x" },
        ]) {
          expect((await post(path, bad)).status).toBe(400);
        }
        expect(
          (await post(`${path}/content`, { seo_title: "x", expected_updated_at: 5 })).status,
        ).toBe(400);
        // Without a version (the Medusa admin) a save goes through as before, and is not audited
        // with the version in it.
        expect((await post(path, { rank: 6 })).status).toBe(200);
        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ entity_id: id });
        expect(JSON.stringify(entries.map((e) => [e.before, e.after]))).not.toContain("updated_at");
        expect(
          (
            await post("/admin/brands/brand_missing", {
              rank: 1,
              expected_updated_at: first.updated_at,
            })
          ).status,
        ).toBe(404);
      });

      it("product brand via additional_data: set, change, clear; delete blocked while linked", async () => {
        const a = (await post("/admin/brands", { name: "Ruijie" })).data.brand;
        const b = (await post("/admin/brands", { name: "Reyee" })).data.brand;
        const brandOf = async () =>
          (await get(`/admin/products/${productId}?fields=+brand.id,+brand.name`)).data.product
            .brand;

        const set = await post(`/admin/products/${productId}`, {
          additional_data: { brand_id: a.id },
        });
        expect(set.status).toBe(200);
        expect(await brandOf()).toMatchObject({ id: a.id, name: "Ruijie" });

        const blocked = await api.delete(`/admin/brands/${a.id}`, {
          headers: owner.headers,
          ...ok,
        });
        expect(blocked.status).toBe(400);
        expect(blocked.data.message).toMatch(/still has products/);
        // The list says how many products each brand has.
        const counts = Object.fromEntries(
          (await get("/admin/brands")).data.brands.map(
            (x: { id: string; product_count: number }) => [x.id, x.product_count],
          ),
        );
        expect(counts).toMatchObject({ [a.id]: 1, [b.id]: 0 });

        await post(`/admin/products/${productId}`, { additional_data: { brand_id: b.id } });
        expect(await brandOf()).toMatchObject({ id: b.id });
        // Other edits leave the brand alone.
        await post(`/admin/products/${productId}`, { title: "PoE switch 8 port (new)" });
        expect(await brandOf()).toMatchObject({ id: b.id });

        const unknown = await post(`/admin/products/${productId}`, {
          additional_data: { brand_id: "brand_missing" },
        });
        expect(unknown.status).toBe(400);
        expect(await brandOf()).toMatchObject({ id: b.id }); // rolled back

        await post(`/admin/products/${productId}`, { additional_data: { brand_id: null } });
        expect(await brandOf()).toBeFalsy();
        expect(
          (await api.delete(`/admin/brands/${a.id}`, { headers: owner.headers, ...ok })).status,
        ).toBe(200);
        expect(
          (await post(`/admin/products/${productId}`, { additional_data: { brand_id: 7 } })).status,
        ).toBe(400);
      });

      it("stale-write check (issue 2325): the same expected updated_at twice, the second is a 409", async () => {
        const path = `/admin/products/${productId}`;
        const seen = (await get(`${path}?fields=id,updated_at`)).data.product.updated_at;
        const save = (title: string, expected?: string, h = owner.headers) =>
          post(path, { title, additional_data: { expected_updated_at: expected } }, h);

        // Checked after the permissions: a role without them gets 403, not 409, and writes nothing.
        expect(
          (
            await save(
              "Nobody",
              "2020-01-01T00:00:00.000Z",
              (await staffUser(getContainer())).headers,
            )
          ).status,
        ).toBe(403);
        expect(
          (await post(path, { additional_data: { expected_updated_at: "yesterday" } })).status,
        ).toBe(400);

        // A failed write gives the claim back, so the same value still saves.
        const failed = await post(path, {
          additional_data: { expected_updated_at: seen, brand_id: "brand_missing" },
        });
        expect(failed.status).toBe(400);

        // Issue 2336: a save that also changes the title fails on the brand before anything is
        // written, so the same value still saves, with no 409 in between.
        const failedWithTitle = await post(path, {
          title: "Not written",
          additional_data: { expected_updated_at: seen, brand_id: "brand_missing" },
        });
        expect(failedWithTitle.status).toBe(400);
        const after = (await get(`${path}?fields=title,updated_at`)).data.product;
        expect(after.title).not.toBe("Not written");
        expect(after.updated_at).toBe(seen);

        const first = await save("First", seen);
        expect([first.status, first.data.product.title]).toEqual([200, "First"]);
        expect(first.data.product.updated_at).not.toBe(seen);
        const second = await save("Second", seen);
        expect([second.status, second.data]).toEqual([
          409,
          {
            type: "conflict",
            code: "product_changed",
            message: expect.stringMatching(/changed while you were editing/),
            updated_at: first.data.product.updated_at,
          },
        ]);
        expect((await get(`${path}?fields=title`)).data.product.title).toBe("First");

        // The answer's updated_at is the next precondition.
        expect((await save("Third", first.data.product.updated_at)).status).toBe(200);
        // Without a precondition (Medusa's own admin) both saves go through, as before.
        expect((await save("Fourth")).status).toBe(200);
        expect((await save("Fifth")).status).toBe(200);
        expect((await get(`${path}?fields=title`)).data.product.title).toBe("Fifth");
      });

      it("stale-write check: a Writer's save carries the precondition; a stale one is a 409, not a 403", async () => {
        const path = `/admin/products/${productId}`;
        const writer = (await staffUser(getContainer(), "writer")).headers;
        const seen = (await get(`${path}?fields=id,updated_at`)).data.product.updated_at;
        const save = (title: string) =>
          post(path, { title, additional_data: { expected_updated_at: seen } }, writer);
        expect((await save("Writer's title")).status).toBe(200);
        const stale = await save("Writer again");
        expect([stale.status, stale.data.code]).toEqual([409, "product_changed"]);
        // The brand is still not a Writer's to change.
        const brand = await post(
          path,
          { additional_data: { expected_updated_at: seen, brand_id: null } },
          writer,
        );
        expect(brand.status).toBe(403);
      });

      it("stale-write check: of two saves sent at once with the same value, exactly one is written", async () => {
        const path = `/admin/products/${productId}`;
        const seen = (await get(`${path}?fields=id,updated_at`)).data.product.updated_at;
        const answers = await Promise.all(
          ["A", "B"].map((title) =>
            post(path, { title, additional_data: { expected_updated_at: seen } }),
          ),
        );
        expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      });
    });
  },
});
