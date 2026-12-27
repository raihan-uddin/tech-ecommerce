import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createProductCategoriesWorkflow,
  createProductsWorkflow,
  updateProductCategoriesWorkflow,
} from "@medusajs/medusa/core-flows";
import { resetHasProductsCache } from "../../src/lib/filter-pages";
import { importCatalogue } from "../../src/lib/import-catalogue";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { BRAND_MODULE } from "../../src/modules/brand";
import type BrandModuleService from "../../src/modules/brand/service";
import { FILTER_PAGE_MODULE } from "../../src/modules/filter-page";
import type FilterPageModuleService from "../../src/modules/filter-page/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

const ROLES = [
  "owner",
  "manager",
  "order_manager",
  "sales_showroom",
  "warehouse_stock",
  "accounts",
  "content_seo",
  "writer",
  "support_readonly",
  "developer",
] as const;

const intro = { en: "Dahua cameras we stock, with prices.", bn: "আমাদের স্টকে থাকা Dahua ক্যামেরা।" };
// The generated create type stores `options` as a record, not the array the column holds.
const options = (values: string[]) =>
  values.map((value) => ({ value, label: { en: value, bn: value } })) as unknown as Record<
    string,
    unknown
  >;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("categories in admin: tree, and indexable filter landing pages (issues 307, 311, 859)", () => {
      let seeded: SeedStoreResult;
      let audit: AuditLogModuleService;
      let staff: Record<(typeof ROLES)[number], Record<string, string>>;
      let cctv: string;
      let ip: string;
      let hidden: string;
      let brand: Record<"dahua" | "hikvision" | "retired", string>;

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        resetHasProductsCache();
        audit = container.resolve(AUDIT_LOG_MODULE);
        staff = Object.fromEntries(
          await Promise.all(
            ROLES.map(async (r) => [r, (await staffUser(container, r)).headers] as const),
          ),
        ) as unknown as typeof staff;
        const create = async (input: Record<string, unknown>) =>
          (
            await createProductCategoriesWorkflow(container).run({
              input: { product_categories: [{ is_active: true, ...input } as never] },
            })
          ).result[0]!.id;
        cctv = await create({ name: "CCTV Camera", handle: "cctv-camera" });
        ip = await create({ name: "IP Camera", handle: "ip-camera", parent_category_id: cctv });
        hidden = await create({ name: "Hidden", handle: "hidden", is_active: false });
        const brands = await container.resolve<BrandModuleService>(BRAND_MODULE).createBrands([
          { name: "Dahua", handle: "dahua" },
          { name: "Hikvision", handle: "hikvision" },
          { name: "Retired", handle: "retired", is_active: false },
        ]);
        brand = Object.fromEntries(brands.map((b) => [b.handle, b.id])) as typeof brand;
      });

      const admin = {
        get: (path: string, headers = staff.owner) => api.get(path, { headers, ...ok }),
        post: (path: string, body: unknown, headers = staff.owner) =>
          api.post(path, body, { headers, ...ok }),
        delete: (path: string, headers = staff.owner) => api.delete(path, { headers, ...ok }),
      };
      const store = (path: string) =>
        api.get(path, { headers: { "x-publishable-api-key": seeded.publishableKey }, ...ok });
      const storePages = async () => (await store("/store/filter-pages")).data.filter_pages;
      const entries = (action: string) =>
        audit.listAuditEntries({ action }, { order: { created_at: "ASC" } }) as unknown as Promise<
          { entity_id: string; actor_role: string; before: unknown; after: unknown }[]
        >;

      it("the category tree is edited with Medusa's own routes: nest, reorder, hide; the Store API follows", async () => {
        const dome = (
          await admin.post("/admin/product-categories", {
            name: "Dome Camera",
            handle: "dome-camera",
            parent_category_id: cctv,
            is_active: true,
          })
        ).data.product_category;
        const tree = async () =>
          (
            await store("/store/product-categories?fields=handle,rank,parent_category_id&limit=100")
          ).data.product_categories
            .filter((c: { parent_category_id: string | null }) => c.parent_category_id === cctv)
            .sort((a: { rank: number }, b: { rank: number }) => a.rank - b.rank)
            .map((c: { handle: string }) => c.handle);
        expect(await tree()).toEqual(["ip-camera", "dome-camera"]);

        // Reorder (what the tree editor's drag sends), then move one out and hide it.
        expect((await admin.post(`/admin/product-categories/${dome.id}`, { rank: 0 })).status).toBe(
          200,
        );
        expect(await tree()).toEqual(["dome-camera", "ip-camera"]);
        expect(
          (
            await admin.post(`/admin/product-categories/${dome.id}`, {
              parent_category_id: null,
              is_active: false,
            })
          ).status,
        ).toBe(200);
        expect(await tree()).toEqual(["ip-camera"]);

        // Catalogue editors only; every change is in the audit log.
        expect(
          (await admin.post(`/admin/product-categories/${dome.id}`, { rank: 0 }, staff.writer))
            .status,
        ).toBe(403);
        for (let i = 0; i < 20 && (await entries("product-categories.update")).length < 2; i++) {
          await new Promise((r) => setTimeout(r, 150));
        }
        expect(await entries("product-categories.create")).toHaveLength(1);
        expect((await entries("product-categories.update")).map((e) => e.entity_id)).toEqual([
          dome.id,
          dome.id,
        ]);
      });

      it("a page added in admin is listed and resolved by the Store API; edits and deletes follow; audited", async () => {
        expect(await storePages()).toEqual([]);
        const created = await admin.post(
          "/admin/filter-pages",
          { category_id: ip, brand_id: brand.dahua, intro: { en: ` ${intro.en} `, bn: intro.bn } },
          staff.content_seo,
        );
        expect(created.status).toBe(201);
        const page = created.data.filter_page;
        expect(page).toMatchObject({
          category_id: ip,
          brand_id: brand.dahua,
          category: { handle: "ip-camera", name: "IP Camera" },
          brand: { handle: "dahua", name: "Dahua" },
          path: "/cctv-camera/ip-camera/dahua",
          live: true,
          intro,
        });

        const listed = {
          category_id: ip,
          category: "ip-camera",
          brand: "dahua",
          attribute: null,
          path: "/cctv-camera/ip-camera/dahua",
          slug: "dahua",
          published: true,
          intro,
          seo_title: null,
          h1: null,
          seo_description: null,
          has_products: false,
        };
        expect(await storePages()).toEqual([listed]);
        expect((await store("/store/filter-pages?category=ip-camera")).data.filter_pages).toEqual([
          listed,
        ]);
        expect((await store("/store/filter-pages?category=cctv-camera")).data.filter_pages).toEqual(
          [],
        );
        expect(
          (await admin.get(`/admin/filter-pages?category_id=${ip}`, staff.writer)).data
            .filter_pages,
        ).toEqual([page]);
        expect(
          (await admin.get(`/admin/filter-pages?category_id=${cctv}`)).data.filter_pages,
        ).toEqual([]);

        // The text.
        const text = { en: "New text.", bn: "নতুন লেখা।" };
        const updated = await admin.post(`/admin/filter-pages/${page.id}`, { intro: text });
        expect(updated.status).toBe(200);
        expect(updated.data.filter_page).toMatchObject({ id: page.id, intro: text });
        expect((await storePages())[0].intro).toEqual(text);

        // The page follows its category and its brand when they are renamed.
        await updateProductCategoriesWorkflow(getContainer()).run({
          input: { selector: { id: ip }, update: { handle: "network-camera" } },
        });
        await admin.post(`/admin/brands/${brand.dahua}`, { handle: "dahua-technology" });
        expect(await storePages()).toEqual([
          {
            ...listed,
            category: "network-camera",
            brand: "dahua-technology",
            path: "/cctv-camera/network-camera/dahua-technology",
            slug: "dahua-technology",
            intro: text,
          },
        ]);
        // The old landing URLs are redirected with the category and the brand, in one hop.
        expect((await store("/store/redirects")).data.redirects).toEqual(
          expect.arrayContaining([
            {
              from_path: "/cctv-camera/ip-camera/dahua",
              to_path: "/cctv-camera/network-camera/dahua-technology",
              type: "301",
            },
            {
              from_path: "/cctv-camera/network-camera/dahua",
              to_path: "/cctv-camera/network-camera/dahua-technology",
              type: "301",
            },
          ]),
        );

        const deleted = await admin.delete(`/admin/filter-pages/${page.id}`, staff.manager);
        expect(deleted.status).toBe(200);
        expect(await storePages()).toEqual([]);
        expect((await admin.delete(`/admin/filter-pages/${page.id}`)).status).toBe(404);
        // The pair is free again.
        expect(
          (
            await admin.post("/admin/filter-pages", {
              category_id: ip,
              brand_id: brand.dahua,
              intro,
            })
          ).status,
        ).toBe(201);

        const snapshot = {
          category_id: ip,
          brand_id: brand.dahua,
          category: "ip-camera",
          brand: "dahua",
        };
        expect(await entries("filter_page.create")).toMatchObject([
          { entity_id: page.id, actor_role: "content_seo", after: { ...snapshot, intro } },
          { actor_role: "owner" },
        ]);
        expect(await entries("filter_page.update")).toMatchObject([
          {
            entity_id: page.id,
            actor_role: "owner",
            before: { ...snapshot, intro },
            after: { ...snapshot, intro: text },
          },
        ]);
        expect(await entries("filter_page.delete")).toMatchObject([
          {
            entity_id: page.id,
            actor_role: "manager",
            before: { category: "network-camera", brand: "dahua-technology", intro: text },
          },
        ]);
        // Audited once: the generic middleware adds no second entry for these routes.
        await new Promise((r) => setTimeout(r, 1000));
        expect(await audit.listAuditEntries({ action: "filter-pages.create" })).toHaveLength(0);
        expect(await audit.listAuditEntries({ entity_type: "filter_page" })).toHaveLength(4);
      });

      it("every filter combination that is not on the list is flagged noindex", async () => {
        await admin.post("/admin/filter-pages", {
          category_id: cctv,
          brand_id: brand.dahua,
          intro,
        });
        const resolve = async (query: string) =>
          (await store(`/store/filter-pages/resolve?${query}`)).data;

        expect(await resolve("category=cctv-camera&brand=dahua")).toEqual({
          noindex: false,
          filter_page: {
            category_id: cctv,
            category: "cctv-camera",
            brand: "dahua",
            attribute: null,
            path: "/cctv-camera/dahua",
            slug: "dahua",
            published: true,
            intro,
            seo_title: null,
            h1: null,
            seo_description: null,
            has_products: false,
          },
        });
        const noindex = { noindex: true, filter_page: null };
        for (const query of [
          "category=cctv-camera&brand=hikvision", // a brand without a page
          "category=ip-camera&brand=dahua", // the page is on another category
          "category=cctv-camera&brand=dahua&brand=hikvision", // two brands
          "category=cctv-camera&brand=dahua&in_stock=1", // the page's brand and one more filter
          "category=cctv-camera&brand=dahua&resolution_mp=4",
          "category=cctv-camera&in_stock=1",
          "category=cctv-camera&price_max=5000",
        ]) {
          expect([query, await resolve(query)]).toEqual([query, noindex]);
        }
        expect((await store("/store/filter-pages/resolve?brand=dahua")).status).toBe(400);
        expect((await store("/store/filter-pages/resolve?category=nope&brand=dahua")).status).toBe(
          404,
        );
        expect(
          (await store("/store/filter-pages/resolve?category=hidden&brand=dahua")).status,
        ).toBe(404);
        expect((await api.get("/store/filter-pages", ok)).status).toBe(400); // no publishable key
      });

      it("a page whose category is hidden or whose brand is switched off is not shown by the shop", async () => {
        for (const [category_id, brand_id] of [
          [hidden, brand.dahua],
          [cctv, brand.retired],
          [cctv, brand.hikvision],
        ]) {
          expect(
            (await admin.post("/admin/filter-pages", { category_id, brand_id, intro })).status,
          ).toBe(201);
        }
        expect((await storePages()).map((p: { path: string }) => p.path)).toEqual([
          "/cctv-camera/hikvision",
        ]);
        const all = (await admin.get("/admin/filter-pages")).data.filter_pages;
        expect(all.map((p: { path: string; live: boolean }) => [p.path, p.live])).toEqual([
          ["/hidden/dahua", false],
          ["/cctv-camera/retired", false],
          ["/cctv-camera/hikvision", true],
        ]);
        expect(
          (await store("/store/filter-pages/resolve?category=cctv-camera&brand=retired")).data,
        ).toEqual({ noindex: true, filter_page: null });
      });

      it("refuses a pair that is taken, a missing category or brand and text the shop would not show; saves nothing", async () => {
        const body = { category_id: cctv, brand_id: brand.dahua, intro };
        expect((await admin.post("/admin/filter-pages", body)).status).toBe(201);
        const taken = await admin.post("/admin/filter-pages", body);
        expect([taken.status, taken.data.message]).toEqual([
          400,
          "This category already has a page for that brand.",
        ]);
        expect(
          (await admin.post("/admin/filter-pages", { ...body, category_id: "pcat_missing" }))
            .status,
        ).toBe(404);
        expect(
          (await admin.post("/admin/filter-pages", { ...body, brand_id: "brand_missing" })).status,
        ).toBe(404);
        const cases: [string, unknown][] = [
          ["write this text", { en: "English only", bn: " " }],
          ["write this text", { en: "", bn: "শুধু বাংলা" }],
          ["plain text", { en: "<b>Dahua</b>", bn: "ডাহুয়া" }],
          ["intro", { en: "x".repeat(1001), bn: "ডাহুয়া" }],
          ["intro", "Dahua cameras"],
          ["de", { en: "Dahua", bn: "ডাহুয়া", de: "Dahua" }],
          ["Latin digits", { en: "৪টি ক্যামেরা", bn: "ডাহুয়া" }],
        ];
        for (const [word, text] of cases) {
          const res = await admin.post("/admin/filter-pages", {
            category_id: ip,
            brand_id: brand.dahua,
            intro: text,
          });
          expect([word, res.status]).toEqual([word, 400]);
          expect(res.data.message).toContain(word);
        }
        expect(
          (await admin.post("/admin/filter-pages", { ...body, category_id: ip, title: "Dahua" }))
            .status,
        ).toBe(400);
        const [page] = (await admin.get("/admin/filter-pages")).data.filter_pages;
        expect(
          (await admin.post(`/admin/filter-pages/${page.id}`, { intro: { en: "", bn: "" } }))
            .status,
        ).toBe(400);
        expect(
          (await admin.post(`/admin/filter-pages/${page.id}`, { intro, brand_id: brand.hikvision }))
            .status,
        ).toBe(400);
        expect((await admin.post("/admin/filter-pages/fpage_missing", { intro })).status).toBe(404);
        expect((await admin.get("/admin/filter-pages")).data.filter_pages).toEqual([page]);
        expect(await entries("filter_page.create")).toHaveLength(1);
        expect(await entries("filter_page.update")).toHaveLength(0);
      });

      it("only roles that may publish content or edit the catalogue can add, edit and delete; catalogue viewers read", async () => {
        const allowed = ["owner", "manager", "content_seo", "developer"];
        const page = (
          await admin.post("/admin/filter-pages", {
            category_id: cctv,
            brand_id: brand.dahua,
            intro,
          })
        ).data.filter_page;
        for (const role of ROLES) {
          const can = allowed.includes(role);
          const added = await admin.post(
            "/admin/filter-pages",
            { category_id: ip, brand_id: brand.hikvision, intro },
            staff[role],
          );
          expect([role, added.status]).toEqual([role, can ? 201 : 403]);
          const edited = await admin.post(`/admin/filter-pages/${page.id}`, { intro }, staff[role]);
          expect([role, edited.status]).toEqual([role, can ? 200 : 403]);
          if (can) {
            const removed = await admin.delete(
              `/admin/filter-pages/${added.data.filter_page.id}`,
              staff[role],
            );
            expect([role, removed.status]).toEqual([role, 200]);
          } else {
            expect((await admin.delete(`/admin/filter-pages/${page.id}`, staff[role])).status).toBe(
              403,
            );
          }
        }
        expect((await admin.get("/admin/filter-pages", staff.writer)).status).toBe(200);
        // Every default role may see the catalogue; a user without a role may not.
        const nobody = (await staffUser(getContainer())).headers;
        expect((await admin.get("/admin/filter-pages", nobody)).status).toBe(403);
        expect((await storePages()).map((p: { path: string }) => p.path)).toEqual([
          "/cctv-camera/dahua",
        ]);
      });

      it("a failed audit write undoes the change", async () => {
        const page = (
          await admin.post("/admin/filter-pages", {
            category_id: cctv,
            brand_id: brand.dahua,
            intro,
          })
        ).data.filter_page;
        const failing = async (run: () => Promise<{ status: number }>) => {
          const spy = jest
            .spyOn(audit, "createAuditEntries")
            .mockRejectedValueOnce(new Error("db down"));
          const res = await run();
          spy.mockRestore();
          expect(res.status).toBeGreaterThanOrEqual(400);
        };
        await failing(() =>
          admin.post("/admin/filter-pages", { category_id: ip, brand_id: brand.dahua, intro }),
        );
        await failing(() =>
          admin.post(`/admin/filter-pages/${page.id}`, { intro: { en: "Lost", bn: "হারানো" } }),
        );
        await failing(() => admin.delete(`/admin/filter-pages/${page.id}`));
        expect((await admin.get("/admin/filter-pages")).data.filter_pages).toEqual([page]);
      });

      const redirectMap = async () =>
        Object.fromEntries(
          (
            (await store("/store/redirects")).data.redirects as {
              from_path: string;
              to_path: string;
            }[]
          ).map((r) => [r.from_path, r.to_path]),
        );
      /** Runs `run` with the nth audit write failing: 2 = the redirect entries, after the main one. */
      const failingAudit = async (nth: number, run: () => Promise<{ status: number }>) => {
        const real = audit.createAuditEntries.bind(audit);
        let calls = 0;
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockImplementation(((...args: unknown[]) =>
            ++calls === nth
              ? Promise.reject(new Error("db down"))
              : (real as (...a: unknown[]) => unknown)(...args)) as never);
        const res = await run();
        spy.mockRestore();
        expect(calls).toBeGreaterThanOrEqual(nth);
        expect(res.status).toBeGreaterThanOrEqual(400);
      };

      it("a brand handle change leaves one-hop 301s from the brand page and its landing pages; audited (issue 1126)", async () => {
        for (const category_id of [cctv, ip]) {
          await admin.post("/admin/filter-pages", { category_id, brand_id: brand.dahua, intro });
        }
        // A change that keeps the handle writes no redirect.
        expect(
          (await admin.post(`/admin/brands/${brand.dahua}`, { name: "Dahua Tech" })).status,
        ).toBe(200);
        expect(await redirectMap()).toEqual({});

        const renamed = await admin.post(
          `/admin/brands/${brand.dahua}`,
          { handle: "dahua-technology" },
          staff.manager,
        );
        expect(renamed.status).toBe(200);
        expect(await redirectMap()).toEqual({
          "/brand/dahua": "/brand/dahua-technology",
          "/cctv-camera/dahua": "/cctv-camera/dahua-technology",
          "/cctv-camera/ip-camera/dahua": "/cctv-camera/ip-camera/dahua-technology",
        });
        expect(await entries("redirect.create")).toMatchObject(
          ["/brand/dahua", "/cctv-camera/dahua", "/cctv-camera/ip-camera/dahua"].map(
            (from_path) => ({ actor_role: "manager", after: { from_path } }),
          ),
        );

        // A second rename: every old address goes straight to the newest one.
        await admin.post(`/admin/brands/${brand.dahua}`, { handle: "dahua-tech" });
        const twice = await redirectMap();
        expect(twice).toEqual({
          "/brand/dahua": "/brand/dahua-tech",
          "/brand/dahua-technology": "/brand/dahua-tech",
          "/cctv-camera/dahua": "/cctv-camera/dahua-tech",
          "/cctv-camera/dahua-technology": "/cctv-camera/dahua-tech",
          "/cctv-camera/ip-camera/dahua": "/cctv-camera/ip-camera/dahua-tech",
          "/cctv-camera/ip-camera/dahua-technology": "/cctv-camera/ip-camera/dahua-tech",
        });
        for (const to of Object.values(twice)) expect(twice).not.toHaveProperty([to]);
        expect(await entries("redirect.update")).toMatchObject(
          Array.from({ length: 3 }, () => ({ actor_role: "owner" })),
        );

        // Back to the first handle: its addresses are pages again, not redirects.
        await admin.post(`/admin/brands/${brand.dahua}`, { handle: "dahua" });
        expect(await redirectMap()).toEqual({
          "/brand/dahua-technology": "/brand/dahua",
          "/brand/dahua-tech": "/brand/dahua",
          "/cctv-camera/dahua-technology": "/cctv-camera/dahua",
          "/cctv-camera/dahua-tech": "/cctv-camera/dahua",
          "/cctv-camera/ip-camera/dahua-technology": "/cctv-camera/ip-camera/dahua",
          "/cctv-camera/ip-camera/dahua-tech": "/cctv-camera/ip-camera/dahua",
        });
        expect(await entries("redirect.delete")).toHaveLength(3);

        // A new brand that takes an old handle gets its address back.
        const created = await admin.post("/admin/brands", {
          name: "Dahua Technology",
          handle: "dahua-technology",
        });
        expect(created.status).toBe(201);
        expect(await redirectMap()).not.toHaveProperty(["/brand/dahua-technology"]);

        // Roles that may not edit the catalogue change nothing.
        const before = await redirectMap();
        expect(
          (await admin.post(`/admin/brands/${brand.dahua}`, { handle: "x" }, staff.writer)).status,
        ).toBe(403);
        // A failed audit write of the redirects undoes them and the rename.
        await failingAudit(2, () => admin.post(`/admin/brands/${brand.dahua}`, { handle: "dh" }));
        expect(await redirectMap()).toEqual(before);
        expect((await admin.get(`/admin/brands/${brand.dahua}`)).data.brand.handle).toBe("dahua");
      });

      it("deleting a page leaves a 301 to its category; adding a page frees its address (issue 1126)", async () => {
        const path = "/cctv-camera/ip-camera/dahua";
        const body = { category_id: ip, brand_id: brand.dahua, intro };
        const page = (await admin.post("/admin/filter-pages", body)).data.filter_page;
        expect(
          (await admin.post("/admin/redirects", { from_path: "/old-dahua", to_path: path })).status,
        ).toBe(201);

        // A failed audit write of the redirect undoes it and the delete.
        await failingAudit(2, () => admin.delete(`/admin/filter-pages/${page.id}`));
        expect(await redirectMap()).toEqual({ "/old-dahua": path });
        expect(await storePages()).toHaveLength(1);

        expect((await admin.delete(`/admin/filter-pages/${page.id}`, staff.manager)).status).toBe(
          200,
        );
        // The address, and an older address that pointed at it, go to the category in one hop.
        expect(await redirectMap()).toEqual({
          [path]: "/cctv-camera/ip-camera",
          "/old-dahua": "/cctv-camera/ip-camera",
        });
        expect((await entries("redirect.create")).at(-1)).toMatchObject({
          actor_role: "manager",
          after: { from_path: path, to_path: "/cctv-camera/ip-camera" },
        });

        // Added again: the page wins its address back.
        expect((await admin.post("/admin/filter-pages", body, staff.content_seo)).status).toBe(201);
        expect(await redirectMap()).toEqual({ "/old-dahua": "/cctv-camera/ip-camera" });
        expect(await entries("redirect.delete")).toMatchObject([
          { actor_role: "content_seo", before: { from_path: path } },
        ]);

        // A page the shop does not show yet keeps the redirect on its address.
        await admin.post("/admin/redirects", {
          from_path: "/hidden/dahua",
          to_path: "/cctv-camera",
        });
        expect(
          (await admin.post("/admin/filter-pages", { ...body, category_id: hidden })).status,
        ).toBe(201);
        expect(await redirectMap()).toHaveProperty(["/hidden/dahua"], "/cctv-camera");
      });

      it("the catalogue import creates the client's starting pages once; staff changes are kept", async () => {
        const container = getContainer();
        const filterPages = [
          { category: "cctv-camera", brand: "dahua", intro },
          { category: "ip-camera", brand: "hikvision", intro },
          { category: "no-such-category", brand: "dahua", intro },
          { category: "cctv-camera", brand: "no-such-brand", intro },
        ];
        const run = async (dryRun = false) =>
          (
            await importCatalogue(
              container,
              { categories: [], products: [], filterPages },
              { dryRun },
            )
          ).counts.filter_pages;
        expect(await run(true)).toBe(2);
        expect(await storePages()).toEqual([]);
        expect(await run()).toBe(2);
        expect((await storePages()).map((p: { path: string }) => p.path)).toEqual([
          "/cctv-camera/dahua",
          "/cctv-camera/ip-camera/hikvision",
        ]);

        // Staff edit one and delete the other: a second import brings neither back.
        const [first, second] = (await admin.get("/admin/filter-pages")).data.filter_pages;
        const text = { en: "Ours.", bn: "আমাদের।" };
        await admin.post(`/admin/filter-pages/${first.id}`, { intro: text });
        await admin.delete(`/admin/filter-pages/${second.id}`);
        expect(await run()).toBe(0);
        expect(await storePages()).toMatchObject([{ path: "/cctv-camera/dahua", intro: text }]);
      });

      it("an attribute value is its own page: one per value, with overrides and demand notes (issue 859)", async () => {
        const container = getContainer();
        const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const created = await attributes.createAttributes([
          {
            key: "resolution_mp",
            label: { en: "Resolution", bn: "রেজোলিউশন" },
            type: "number",
            unit: "MP",
          },
          {
            key: "power",
            // No Bangla, as stored since #1806 (issue 1818).
            label: { en: "Power" },
            type: "enum",
            options: [{ value: "poe", label: { en: "PoE" } }] as unknown as Record<string, unknown>,
          },
          {
            key: "ip",
            label: { en: "IP", bn: "IP" },
            type: "enum",
            options: options(["camera"]),
          },
          {
            key: "dahua",
            label: { en: "Dahua", bn: "Dahua" },
            type: "enum",
            options: options(["."]),
          },
          { key: "audio", label: { en: "Audio", bn: "অডিও" }, type: "boolean" },
          { key: "night_colour", label: { en: "Colour at night", bn: "" }, type: "boolean" },
        ]);
        const id = Object.fromEntries(created.map((a) => [a.key, a.id]));
        await attributes.createCategoryAttributes([
          { category_id: cctv, attribute_id: id.resolution_mp!, rank: 1 },
          { category_id: cctv, attribute_id: id.power!, rank: 2 },
          { category_id: cctv, attribute_id: id.ip!, rank: 3 },
          { category_id: cctv, attribute_id: id.dahua!, rank: 4 },
          { category_id: cctv, attribute_id: id.audio!, rank: 5, is_facet: false },
          { category_id: cctv, attribute_id: id.night_colour!, rank: 6 },
        ]);
        const { result: products } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Bullet 4MP",
                handle: "bullet-4mp",
                status: ProductStatus.PUBLISHED,
                category_ids: [ip],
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
        await attributes.createProductAttributeValues([
          { product_id: products[0]!.id, attribute_id: id.resolution_mp!, value_number: 4 },
          { product_id: products[0]!.id, attribute_id: id.power!, value_text: "poe" },
          { product_id: products[0]!.id, attribute_id: id.night_colour!, value_bool: true },
        ]);

        const facets = (await admin.get(`/admin/filter-pages?category_id=${cctv}`)).data.facets;
        expect(facets.map((f: { key: string }) => f.key)).toEqual([
          "resolution_mp",
          "power",
          "ip",
          "dahua",
          "night_colour",
        ]);
        // Yes/no (issue 1818): staff pick "yes", the page's heading has the filter's name.
        const night = { category_id: cctv, attribute_id: id.night_colour, value: "true", intro };
        const choices = async () =>
          (await admin.get(`/admin/filter-pages?category_id=${cctv}`)).data.facets.at(-1)?.values;
        expect(await choices()).toEqual([
          {
            value: "true",
            label: { en: "Yes", bn: "হ্যাঁ" },
            heading: { en: "Colour at night", bn: "কালার নাইট ভিশনসহ" },
          },
        ]);
        const nightPage = (await admin.post("/admin/filter-pages", night)).data.filter_page;
        const headings = async () =>
          (await storePages()).map((p: { attribute: { value_label: unknown } }) => {
            return p.attribute.value_label;
          });
        expect(await headings()).toEqual([{ en: "Colour at night", bn: "কালার নাইট ভিশনসহ" }]);
        // "No" is not offered for a new page, also when a product has it.
        const [value] = await attributes.listProductAttributeValues({
          attribute_id: id.night_colour!,
        });
        await attributes.updateProductAttributeValues({ id: value!.id, value_bool: false });
        const refused = await admin.post("/admin/filter-pages", { ...night, value: "false" });
        expect(refused.data.message).toBe("That value is not on this category.");
        // A page for "no" made before keeps working.
        const filterPages = container.resolve<FilterPageModuleService>(FILTER_PAGE_MODULE);
        await filterPages.updateFilterPages({ id: nightPage.id, attribute_value: "false" });
        expect(await headings()).toEqual([
          { en: "No Colour at night", bn: "কালার নাইট ভিশন ছাড়া" },
        ]);
        await filterPages.deleteFilterPages(nightPage.id);

        expect(facets.find((f: { key: string }) => f.key === "resolution_mp").values).toEqual([
          { value: "4", label: { en: "4MP", bn: "4MP" }, heading: { en: "4MP", bn: "4MP" } },
        ]);

        const blocked = await admin.post("/admin/filter-pages", {
          category_id: cctv,
          attribute_id: id.ip,
          value: "camera",
          intro,
        });
        expect([blocked.status, blocked.data.message]).toEqual([
          400,
          "That address is already a category.",
        ]);
        const brandClash = await admin.post("/admin/filter-pages", {
          category_id: cctv,
          attribute_id: id.dahua,
          value: ".",
          intro,
        });
        expect([brandClash.status, brandClash.data.message]).toEqual([
          400,
          "That address is already a brand.",
        ]);
        expect(
          (
            await admin.post("/admin/filter-pages", {
              category_id: cctv,
              brand_id: brand.dahua,
              attribute_id: id.power,
              value: "poe",
              intro,
            })
          ).status,
        ).toBe(400);
        expect(
          (
            await admin.post("/admin/filter-pages", {
              category_id: cctv,
              attribute_id: id.audio,
              value: "true",
              intro,
            })
          ).data.message,
        ).toBe("This attribute is not a filter on that category.");
        expect(
          (
            await admin.post("/admin/filter-pages", {
              category_id: cctv,
              attribute_id: id.resolution_mp,
              value: "8",
              intro,
            })
          ).data.message,
        ).toBe("That value is not on this category.");

        const seo = { en: "4MP CCTV", bn: "" };
        const createdPage = await admin.post("/admin/filter-pages", {
          category_id: cctv,
          attribute_id: id.resolution_mp,
          value: "4.0",
          intro,
          seo_title: seo,
          h1: { en: "", bn: "4MP ক্যামেরা" },
          published: true,
          target_query: " 4mp cctv ",
          search_volume: 900,
          demand_notes: "Keep while it ranks.",
        });
        expect(createdPage.status).toBe(201);
        const page = createdPage.data.filter_page;
        expect(page).toMatchObject({
          category_id: cctv,
          brand_id: null,
          attribute_id: id.resolution_mp,
          attribute_value: "4",
          path: "/cctv-camera/4mp",
          slug: "4mp",
          published: true,
          seo_title: seo,
          h1: { en: "", bn: "4MP ক্যামেরা" },
          target_query: "4mp cctv",
          search_volume: 900,
          demand_notes: "Keep while it ranks.",
          attribute: { key: "resolution_mp", value: "4", value_label: { en: "4MP", bn: "4MP" } },
        });
        const storePage = (await storePages()).find((p: { slug: string }) => p.slug === "4mp");
        expect(storePage).toEqual({
          category_id: cctv,
          category: "cctv-camera",
          brand: null,
          attribute: {
            key: "resolution_mp",
            value: "4",
            unit: "MP",
            name: { en: "Resolution", bn: "রেজোলিউশন" },
            value_label: { en: "4MP", bn: "4MP" },
          },
          path: "/cctv-camera/4mp",
          slug: "4mp",
          published: true,
          intro,
          seo_title: seo,
          h1: { en: "", bn: "4MP ক্যামেরা" },
          seo_description: null,
          // The 4MP bullet is in IP Camera, under CCTV Camera.
          has_products: true,
        });
        expect(storePage).not.toHaveProperty("target_query");
        expect(storePage).not.toHaveProperty("search_volume");
        expect(
          (await store("/store/filter-pages/resolve?category=cctv-camera&attr_resolution_mp=4"))
            .data,
        ).toEqual({ noindex: false, filter_page: storePage });
        // A second filter, or the page switched off, is not an indexable combination.
        expect(
          (
            await store(
              "/store/filter-pages/resolve?category=cctv-camera&attr_resolution_mp=4&brand=dahua",
            )
          ).data,
        ).toEqual({ noindex: true, filter_page: null });
        const hiddenPage = await admin.post(`/admin/filter-pages/${page.id}`, {
          published: false,
        });
        expect(hiddenPage.status).toBe(200);
        expect(hiddenPage.data.filter_page.published).toBe(false);
        expect((await storePages()).find((p: { slug: string }) => p.slug === "4mp").published).toBe(
          false,
        );
        expect(
          (await store("/store/filter-pages/resolve?category=cctv-camera&attr_resolution_mp=4"))
            .data,
        ).toEqual({ noindex: true, filter_page: null });
        expect(
          (
            await admin.post("/admin/filter-pages", {
              category_id: cctv,
              attribute_id: id.resolution_mp,
              value: "4",
              intro,
            })
          ).data.message,
        ).toBe("This category already has a page for that value.");
        const power = await admin.post("/admin/filter-pages", {
          category_id: cctv,
          attribute_id: id.power,
          value: "poe",
          intro,
          seo_title: { en: "", bn: "" },
        });
        expect(power.status).toBe(201);
        expect(power.data.filter_page).toMatchObject({
          path: "/cctv-camera/power-poe",
          slug: "power-poe",
          seo_title: null,
          attribute: {
            name: { en: "Power", bn: "পাওয়ার" },
            value_label: { en: "PoE", bn: "PoE" },
          },
        });
        expect(
          (
            await admin.post(`/admin/filter-pages/${power.data.filter_page.id}`, {
              seo_title: { en: "ক্যামেরা ৪", bn: "" },
            })
          ).data.message,
        ).toContain("Latin digits");
        expect(await entries("filter_page.create")).toHaveLength(3);
      });

      it("has_products: a published product with the brand or value in the category or under it (issue 859 review)", async () => {
        const container = getContainer();
        const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const [resolution] = await attributes.createAttributes([
          {
            key: "resolution_mp",
            label: { en: "Resolution", bn: "Resolution" },
            type: "number",
            unit: "MP",
          },
        ]);
        await attributes.createCategoryAttributes([
          { category_id: cctv, attribute_id: resolution!.id, rank: 1 },
          { category_id: ip, attribute_id: resolution!.id, rank: 1 },
        ]);
        const product = (handle: string, status: ProductStatus, category: string) => ({
          title: handle,
          handle,
          status,
          category_ids: [category],
          options: [{ title: "Default", values: ["Default"] }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount: 4000 }],
            },
          ],
        });
        const { result: products } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("bullet-4mp", ProductStatus.PUBLISHED, ip),
              product("dome-8mp", ProductStatus.DRAFT, ip),
            ],
          },
        });
        await attributes.createProductAttributeValues([
          { product_id: products[0]!.id, attribute_id: resolution!.id, value_number: 4 },
          { product_id: products[1]!.id, attribute_id: resolution!.id, value_number: 8 },
        ]);
        expect(
          (
            await admin.post(`/admin/products/${products[0]!.id}`, {
              additional_data: { brand_id: brand.dahua },
            })
          ).status,
        ).toBe(200);
        const add = async (body: Record<string, unknown>) =>
          expect((await admin.post("/admin/filter-pages", { intro, ...body })).status).toBe(201);
        await add({ category_id: cctv, attribute_id: resolution!.id, value: "4" }); // child has it
        await add({ category_id: ip, attribute_id: resolution!.id, value: "4" });
        await add({ category_id: cctv, brand_id: brand.dahua });
        await add({ category_id: cctv, brand_id: brand.hikvision }); // no product
        // Only a draft has 8MP, so the page is thin.
        await add({ category_id: ip, attribute_id: resolution!.id, value: "8" });

        const shown = async () =>
          Object.fromEntries(
            (await storePages()).map((p: { path: string; has_products: boolean }) => [
              p.path,
              p.has_products,
            ]),
          );
        expect(await shown()).toEqual({
          "/cctv-camera/4mp": true,
          "/cctv-camera/ip-camera/4mp": true,
          "/cctv-camera/dahua": true,
          "/cctv-camera/hikvision": false,
          "/cctv-camera/ip-camera/8mp": false,
        });

        // A product redirected to its successor is listed nowhere, so it does not count.
        await container.resolve(Modules.PRODUCT).updateProducts(products[0]!.id, {
          metadata: {
            manufacturer_discontinued: true,
            redirect_to_successor: true,
            successor_id: products[1]!.id,
          },
        });
        resetHasProductsCache();
        expect(Object.values(await shown()).every((v) => v === false)).toBe(true);
      });

      it("an attribute page keeps its address when the attribute changes; a new address leaves a 301 (issue 859 review)", async () => {
        const container = getContainer();
        const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const [resolution, power] = await attributes.createAttributes([
          {
            key: "resolution_mp",
            label: { en: "Resolution", bn: "Resolution" },
            type: "number",
            unit: "MP",
          },
          {
            key: "power",
            label: { en: "Power", bn: "Power" },
            type: "enum",
            options: options(["poe", "dc"]),
          },
        ]);
        await attributes.createCategoryAttributes([
          { category_id: cctv, attribute_id: resolution!.id, rank: 1 },
          { category_id: cctv, attribute_id: power!.id, rank: 2 },
        ]);
        const { result: products } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Bullet 4MP",
                handle: "bullet-4mp",
                status: ProductStatus.PUBLISHED,
                category_ids: [cctv],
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
        await attributes.createProductAttributeValues([
          { product_id: products[0]!.id, attribute_id: resolution!.id, value_number: 4 },
        ]);
        const page = (
          await admin.post("/admin/filter-pages", {
            category_id: cctv,
            attribute_id: resolution!.id,
            value: "4",
            intro,
          })
        ).data.filter_page;
        expect(page.path).toBe("/cctv-camera/4mp");
        const resolve = async () =>
          (await store("/store/filter-pages/resolve?category=cctv-camera&attr_resolution_mp=4"))
            .data.filter_page?.path;

        // Staff edit the attribute's unit and key: the indexed address stays.
        await attributes.updateAttributes({ id: resolution!.id, unit: "Megapixel" });
        expect((await storePages()).map((p: { path: string }) => p.path)).toEqual([
          "/cctv-camera/4mp",
        ]);
        await attributes.updateAttributes({ id: resolution!.id, key: "resolution" });
        expect(
          (await store("/store/filter-pages/resolve?category=cctv-camera&attr_resolution=4")).data
            .filter_page.path,
        ).toBe("/cctv-camera/4mp");
        await attributes.updateAttributes({ id: resolution!.id, key: "resolution_mp", unit: "MP" });
        expect(await resolve()).toBe("/cctv-camera/4mp");

        // Staff give it a new address: the old one gets a 301 in one hop; audited.
        await admin.post("/admin/redirects", {
          from_path: "/old-4mp",
          to_path: "/cctv-camera/4mp",
        });
        const moved = await admin.post(
          `/admin/filter-pages/${page.id}`,
          { slug: "4mp-cctv-camera" },
          staff.content_seo,
        );
        expect(moved.status).toBe(200);
        expect(moved.data.filter_page).toMatchObject({
          path: "/cctv-camera/4mp-cctv-camera",
          slug: "4mp-cctv-camera",
        });
        expect(await resolve()).toBe("/cctv-camera/4mp-cctv-camera");
        expect(await redirectMap()).toEqual({
          "/cctv-camera/4mp": "/cctv-camera/4mp-cctv-camera",
          "/old-4mp": "/cctv-camera/4mp-cctv-camera",
        });
        expect((await entries("filter_page.update")).at(-1)).toMatchObject({
          actor_role: "content_seo",
          before: { slug: "4mp" },
          after: { slug: "4mp-cctv-camera" },
        });

        // Back to the first address: it is a page again, not a redirect.
        await admin.post(`/admin/filter-pages/${page.id}`, { slug: "4mp" });
        expect(await redirectMap()).toEqual({
          "/cctv-camera/4mp-cctv-camera": "/cctv-camera/4mp",
          "/old-4mp": "/cctv-camera/4mp",
        });

        // Refused: a bad address, one taken by another page, a category or a brand, and a brand
        // page's address. Nothing changes.
        const poe = (
          await admin.post("/admin/filter-pages", {
            category_id: cctv,
            attribute_id: power!.id,
            value: "poe",
            intro,
          })
        ).data.filter_page;
        const brandPage = (
          await admin.post("/admin/filter-pages", {
            category_id: cctv,
            brand_id: brand.dahua,
            intro,
          })
        ).data.filter_page;
        const refused: [string, string, string][] = [
          [page.id, "4MP Camera", "lowercase"],
          [page.id, "-4mp", "lowercase"],
          [poe.id, "4mp", "already has a page at that address"],
          [page.id, "ip-camera", "already a category"],
          [page.id, "hikvision", "already a brand"],
          [brandPage.id, "dahua-cameras", "brand's handle"],
        ];
        for (const [id, slug, word] of refused) {
          const res = await admin.post(`/admin/filter-pages/${id}`, { slug });
          expect([slug, res.status]).toEqual([slug, 400]);
          expect(res.data.message).toContain(word);
        }
        // A failed audit write undoes the move and its redirects.
        const before = await redirectMap();
        await failingAudit(2, () => admin.post(`/admin/filter-pages/${page.id}`, { slug: "x4mp" }));
        expect(await redirectMap()).toEqual(before);
        expect(await resolve()).toBe("/cctv-camera/4mp");
        // Sending the same address changes nothing.
        expect((await admin.post(`/admin/filter-pages/${page.id}`, { slug: "4mp" })).status).toBe(
          200,
        );
        expect(await redirectMap()).toEqual(before);
      });

      it("the database keeps two live pages of a category off one address (issue 859 review)", async () => {
        const container = getContainer();
        const attributes = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
        const [power] = await attributes.createAttributes([
          {
            key: "power",
            label: { en: "Power", bn: "Power" },
            type: "enum",
            options: options(["poe", "dc"]),
          },
        ]);
        await attributes.createCategoryAttributes([
          { category_id: cctv, attribute_id: power!.id, rank: 1 },
          { category_id: ip, attribute_id: power!.id, rank: 1 },
        ]);
        const add = async (category_id: string, value: string) =>
          (
            await admin.post("/admin/filter-pages", {
              category_id,
              attribute_id: power!.id,
              value,
              intro,
            })
          ).data.filter_page as { id: string; slug: string };
        const poe = await add(cctv, "poe");
        const dc = await add(cctv, "dc");
        const other = await add(ip, "dc");
        const service = container.resolve<FilterPageModuleService>(FILTER_PAGE_MODULE);
        // Past the workflow's own check (a race, or a direct write): the unique index refuses it.
        await expect(service.updateFilterPages({ id: dc.id, slug: poe.slug })).rejects.toThrow();
        // Another category, or a deleted page, does not hold the address.
        await service.updateFilterPages({ id: other.id, slug: poe.slug });
        await service.softDeleteFilterPages(poe.id);
        await service.updateFilterPages({ id: dc.id, slug: poe.slug });
        const rows = await service.listFilterPages({ category_id: cctv }, { select: ["slug"] });
        expect(rows.map((r) => r.slug)).toEqual([poe.slug]);
      });
    });
  },
});
