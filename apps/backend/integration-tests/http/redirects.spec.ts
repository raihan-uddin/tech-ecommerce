import { Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import {
  createProductCategoriesWorkflow,
  createProductsWorkflow,
  updateProductCategoriesWorkflow,
  updateProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { BRAND_MODULE } from "../../src/modules/brand";
import type BrandModuleService from "../../src/modules/brand/service";
import { FILTER_PAGE_MODULE } from "../../src/modules/filter-page";
import type FilterPageModuleService from "../../src/modules/filter-page/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };
const [client] = loadAllClients();
/** The rules as pairs, without `type`, for the checks that are about where a path goes. */
const pairs = (rows: { from_path: string; to_path: string | null }[]) =>
  rows.map(({ from_path, to_path }) => ({ from_path, to_path }));

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("301 redirects: admin list and the store feed (issue 261)", () => {
      let seo: Awaited<ReturnType<typeof staffUser>>;

      beforeEach(async () => {
        await seedRoles(getContainer());
        seo = await staffUser(getContainer(), "content_seo");
      });

      const add = (from_path: string, to_path: string, headers = seo.headers) =>
        api.post("/admin/redirects", { from_path, to_path }, { headers, ...ok });
      const list = (query = "", headers = seo.headers) =>
        api.get(`/admin/redirects${query}`, { headers, ...ok });

      it("add, list with search, feed for the storefront, delete; audited", async () => {
        const created = await add(" /old-cameras/ ", "/cctv-camera");
        expect(created.status).toBe(201);
        // Stored normalised: trimmed, no trailing slash.
        expect(created.data.redirect).toEqual({
          id: expect.any(String),
          from_path: "/old-cameras",
          to_path: "/cctv-camera",
          type: "301",
        });
        const id = created.data.redirect.id as string;
        expect((await add("/Old-NVR", "/recorder/nvr")).status).toBe(201);

        const all = await list();
        expect(all.status).toBe(200);
        expect(all.data.count).toBe(2);
        expect(all.data.redirects.map((r: { from_path: string }) => r.from_path).sort()).toEqual([
          "/Old-NVR",
          "/old-cameras",
        ]);
        expect((await list("?q=nvr")).data.redirects).toHaveLength(1);

        // The public feed: paths only.
        const { publishableKey } = await seedStore(getContainer(), client!);
        const feed = await api.get("/store/redirects", {
          headers: { "x-publishable-api-key": publishableKey },
          ...ok,
        });
        expect(feed.status).toBe(200);
        expect(feed.headers["cache-control"]).toBe("no-store");
        expect(feed.data.redirects).toEqual(
          expect.arrayContaining([
            { from_path: "/old-cameras", to_path: "/cctv-camera", type: "301" },
            { from_path: "/Old-NVR", to_path: "/recorder/nvr", type: "301" },
          ]),
        );
        expect(feed.data.redirects).toHaveLength(2);

        const removed = await api.delete(`/admin/redirects/${id}`, { headers: seo.headers, ...ok });
        expect(removed.status).toBe(200);
        expect((await list()).data.count).toBe(1);
        // The old path is free again.
        expect((await add("/old-cameras", "/cctv-camera/ip-camera")).status).toBe(201);

        // A Bangla slug pasted percent-encoded is stored decoded.
        const pasted = await add(encodeURI("/পুরোনো-ক্যামেরা"), "/cctv-camera");
        expect(pasted.status).toBe(201);
        expect(pasted.data.redirect.from_path).toBe("/পুরোনো-ক্যামেরা");

        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries(
          { entity_id: id },
          { order: { created_at: "ASC" } },
        );
        expect(entries.map((e) => e.action)).toEqual(["redirect.create", "redirect.delete"]);
        expect(entries[0]).toMatchObject({
          actor_user_id: seo.user.id,
          entity_type: "redirect",
          after: { from_path: "/old-cameras", to_path: "/cctv-camera" },
        });
        expect(entries[1]).toMatchObject({ before: { from_path: "/old-cameras" } });
      });

      it("a path can be marked gone (410): no target, in the feed, never chained, audited (issue 517)", async () => {
        const gone = await api.post(
          "/admin/redirects",
          { from_path: "/discontinued-cam", type: "410" },
          { headers: seo.headers, ...ok },
        );
        expect(gone.status).toBe(201);
        expect(gone.data.redirect).toEqual({
          id: expect.any(String),
          from_path: "/discontinued-cam",
          to_path: null,
          type: "410",
        });
        // A 301 may still point at it; the 410 row is not followed or collapsed.
        expect((await add("/older-cam", "/discontinued-cam")).status).toBe(201);
        expect((await list()).data.redirects).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ from_path: "/discontinued-cam", type: "410", to_path: null }),
            expect.objectContaining({ from_path: "/older-cam", to_path: "/discontinued-cam" }),
          ]),
        );
        // The same path cannot have a second rule of either kind.
        const again = await add("/discontinued-cam", "/cctv-camera");
        expect(again.status).toBe(400);
        expect(again.data.message).toMatch(/already has a redirect or a 'gone' rule/);

        const { publishableKey } = await seedStore(getContainer(), client!);
        const feed = await api.get("/store/redirects", {
          headers: { "x-publishable-api-key": publishableKey },
          ...ok,
        });
        expect(feed.data.redirects).toEqual(
          expect.arrayContaining([{ from_path: "/discontinued-cam", to_path: null, type: "410" }]),
        );

        // Bad bodies: a 301 needs a target, a 410 takes none.
        const post = (body: Record<string, unknown>) =>
          api.post("/admin/redirects", body, { headers: seo.headers, ...ok });
        expect((await post({ from_path: "/x", type: "301" })).status).toBe(400);
        expect((await post({ from_path: "/x", to_path: "/y", type: "410" })).status).toBe(400);
        expect((await post({ from_path: "/x", type: "302", to_path: "/y" })).status).toBe(400);
        expect((await post({ from_path: "/bn/x", type: "410" })).status).toBe(400);

        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ entity_id: gone.data.redirect.id });
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          action: "redirect.create",
          after: { from_path: "/discontinued-cam", to_path: null, type: "410" },
        });

        // Deleting the rule frees the path.
        const del = await api.delete(`/admin/redirects/${gone.data.redirect.id}`, {
          headers: seo.headers,
          ...ok,
        });
        expect(del.status).toBe(200);
        expect((await add("/discontinued-cam", "/cctv-camera")).status).toBe(201);
      });

      it("imports a CSV: row errors with line numbers, a dry run writes nothing, audited, RBAC (issue 517)", async () => {
        const importCsv = (csv: string, dry_run = false, headers = seo.headers) =>
          api.post("/admin/redirects/import", { csv, dry_run }, { headers, ...ok });
        expect((await add("/b-old", "/c-new")).status).toBe(201);
        const csv = [
          "from,to,type",
          "/a-old,/b-old", // leads to a rule: stored as /a-old -> /c-new
          "/b-old,/x", // already has a rule
          "/dead-page,,410",
          "/bad,/bn/y", // language prefix
          "/old-nvr,/recorder/nvr",
          "/pointer,/dead-page", // a 301 to a path marked gone later is fine
        ].join("\n");

        const dry = await importCsv(csv, true);
        expect(dry.status).toBe(200);
        expect(dry.data).toMatchObject({ dry_run: true, created: 3, gone: 1, updated: 0 });
        expect(dry.data.errors).toEqual([
          expect.objectContaining({ line: 3, from: "/b-old" }),
          expect.objectContaining({ line: 5, from: "/bad" }),
        ]);
        expect((await list()).data.count).toBe(1); // nothing written

        const done = await importCsv(csv);
        expect(done.status).toBe(201);
        expect(done.data).toMatchObject({ dry_run: false, created: 3, gone: 1, updated: 0 });
        expect(done.data.errors).toHaveLength(2);

        const rules = (await list("?limit=200")).data.redirects as {
          from_path: string;
          to_path: string | null;
          type: string;
        }[];
        const byFrom = Object.fromEntries(rules.map((r) => [r.from_path, r]));
        expect(byFrom["/a-old"]).toMatchObject({ to_path: "/c-new", type: "301" });
        expect(byFrom["/dead-page"]).toMatchObject({ to_path: null, type: "410" });
        expect(byFrom["/old-nvr"]).toMatchObject({ to_path: "/recorder/nvr" });
        expect(byFrom["/pointer"]).toMatchObject({ to_path: "/dead-page" });
        expect(byFrom["/bad"]).toBeUndefined();

        // One audit entry per saved rule, by the staff member.
        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({
          entity_type: "redirect",
          action: "redirect.create",
        });
        const imported = entries.filter((e) => e.actor_user_id === seo.user.id);
        expect(imported.map((e) => (e.after as { from_path: string }).from_path).sort()).toEqual(
          ["/a-old", "/b-old", "/dead-page", "/old-nvr", "/pointer"].sort(),
        );

        // A second import of the same file adds nothing (every row already has a rule).
        const again = await importCsv(csv);
        expect(again.data).toMatchObject({ created: 0, gone: 0 });
        expect(again.data.errors).toHaveLength(6);

        // A file that points an existing rule's target elsewhere re-points it, audited as an update.
        const repoint = await importCsv("/c-new,/final-page");
        expect(repoint.data).toMatchObject({ created: 1, updated: 2 });
        const after = Object.fromEntries(
          (
            (await list("?limit=200")).data.redirects as {
              from_path: string;
              to_path: string | null;
            }[]
          ).map((r) => [r.from_path, r.to_path]),
        );
        expect(after["/b-old"]).toBe("/final-page");
        expect(after["/a-old"]).toBe("/final-page");
        const updates = await audit.listAuditEntries({
          entity_type: "redirect",
          action: "redirect.update",
        });
        expect(updates).toHaveLength(2);

        // Empty or oversized files and bad bodies are refused.
        expect((await importCsv("   \n")).status).toBe(400);
        expect((await importCsv("from,to,type")).status).toBe(400);
        const big = Array.from({ length: 2001 }, (_, i) => `/p${i},/q${i}`).join("\n");
        expect((await importCsv(big)).status).toBe(400);
        expect(
          (
            await api.post(
              "/admin/redirects/import",
              { csv: "/a,/b", extra: 1 },
              { headers: seo.headers, ...ok },
            )
          ).status,
        ).toBe(400);

        // Roles: reading is not enough; the import is publishing.
        const writer = await staffUser(getContainer(), "writer");
        expect((await importCsv("/w,/x", false, writer.headers)).status).toBe(403);
        expect((await api.post("/admin/redirects/import", { csv: "/w,/x" }, ok)).status).toBe(401);
      });

      it("refuses a duplicate, a loop, the same path and paths that are not site paths", async () => {
        expect((await add("/a", "/b")).status).toBe(201);
        expect((await add("/b", "/c")).status).toBe(201);

        const duplicate = await add("/a", "/z");
        expect(duplicate.status).toBe(400);
        expect(duplicate.data.message).toMatch(/already has a redirect/);
        // c → a would close a → b → c → a; a longer chain without a loop is fine.
        const loop = await add("/c", "/a");
        expect(loop.status).toBe(400);
        expect(loop.data.message).toMatch(/loop/);
        expect((await add("/c", "/d")).status).toBe(201);

        const bad: [string, string][] = [
          ["/same", "/same"],
          ["/same/", "/same"],
          ["/", "/cctv-camera"], // the home page
          ["/api/revalidate", "/x"],
          ["old-page", "/x"], // not a path
          ["/x", "https://evil.example.test/"], // never another site
          ["/x", "//evil.example.test"],
          ["/x", "/\\\\evil.example.test"],
          ["/x?id=5", "/y"],
          ["/bn/x", "/y"],
          ["/x", "/bn/y"],
          ["/en/x", "/y"], // the default locale has no prefix on the shop
          ["/x", "/en"],
          ["/%E0%A4%A", "/y"], // broken escape
          ["/old.html", "/y"],
          ["/x", "/y z"],
        ];
        for (const [from, to] of bad) {
          expect({ from, to, status: (await add(from, to)).status }).toEqual({
            from,
            to,
            status: 400,
          });
        }
        expect(
          (await api.post("/admin/redirects", { from_path: "/q" }, { headers: seo.headers, ...ok }))
            .status,
        ).toBe(400);
        expect((await list()).data.count).toBe(3);
      });

      it("RBAC: content.view reads, content.publish writes; nothing without a role", async () => {
        const container = getContainer();
        const created = await add("/old", "/new");
        const id = created.data.redirect.id as string;

        const writer = await staffUser(container, "writer"); // content.view, no publish
        expect((await list("", writer.headers)).status).toBe(200);
        expect((await add("/w", "/x", writer.headers)).status).toBe(403);
        expect(
          (await api.delete(`/admin/redirects/${id}`, { headers: writer.headers, ...ok })).status,
        ).toBe(403);

        const orders = await staffUser(container, "order_manager"); // no content keys
        expect((await list("", orders.headers)).status).toBe(403);
        expect((await add("/o", "/x", orders.headers)).status).toBe(403);

        const nobody = await staffUser(container);
        expect((await list("", nobody.headers)).status).toBe(403);
        expect((await api.get("/admin/redirects", ok)).status).toBe(401);
        expect(
          (await api.post("/admin/redirects", { from_path: "/n", to_path: "/x" }, ok)).status,
        ).toBe(401);

        const manager = await staffUser(container, "manager");
        expect((await add("/m", "/x", manager.headers)).status).toBe(201);
        expect((await list()).data.count).toBe(2);
      });

      it("automatic 301s on product slug changes, one-hop collapse, reuse removal, and audit (issue 852)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const { publishableKey } = await seedStore(container, client!);

        const { result: created } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Test Bullet Camera",
                handle: "slug-prod-a",
                options: [{ title: "Default", values: ["Default"] }],
                variants: [{ title: "Default", options: { Default: "Default" } }],
              },
            ],
          },
        });
        const productId = created[0]!.id;

        // 1. Rename via Medusa Admin HTTP route: A → B.
        const r1 = await api.post(
          `/admin/products/${productId}`,
          { handle: "slug-prod-b" },
          { headers: owner.headers, ...ok },
        );
        expect(r1.status).toBe(200);

        const feed1 = await api.get("/store/redirects", {
          headers: { "x-publishable-api-key": publishableKey },
          ...ok,
        });
        expect(pairs(feed1.data.redirects)).toEqual([
          { from_path: "/slug-prod-a", to_path: "/slug-prod-b" },
        ]);

        // Audit entry recorded with the staff member who changed the handle.
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const createAudits = await audit.listAuditEntries({
          entity_type: "redirect",
          action: "redirect.create",
        });
        expect(createAudits).toHaveLength(1);
        expect(createAudits[0]).toMatchObject({
          actor_user_id: owner.user.id,
          after: { from_path: "/slug-prod-a", to_path: "/slug-prod-b" },
        });

        // 2. Rename again via workflow directly (as catalogue import does): B → C.
        //    Must collapse A → B into A → C (one hop only, no chain!).
        await updateProductsWorkflow(container).run({
          input: { selector: { id: productId }, update: { handle: "slug-prod-c" } },
        });
        const feed2 = await api.get("/store/redirects", {
          headers: { "x-publishable-api-key": publishableKey },
          ...ok,
        });
        expect(pairs(feed2.data.redirects)).toEqual(
          expect.arrayContaining([
            { from_path: "/slug-prod-a", to_path: "/slug-prod-c" },
            { from_path: "/slug-prod-b", to_path: "/slug-prod-c" },
          ]),
        );
        expect(feed2.data.redirects).toHaveLength(2);

        const updateAudits = await audit.listAuditEntries({
          entity_type: "redirect",
          action: "redirect.update",
        });
        expect(updateAudits).toHaveLength(1);
        expect(updateAudits[0]).toMatchObject({
          source: "system",
          before: { from_path: "/slug-prod-a", to_path: "/slug-prod-b" },
          after: { from_path: "/slug-prod-a", to_path: "/slug-prod-c" },
        });

        // 3. Reusing an old path with a published product removes its redirect so the live page wins.
        //    A draft would keep the redirect (issue 1042); this product is published.
        await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Reused Slug Camera",
                handle: "slug-prod-a",
                status: "published",
                options: [{ title: "Default", values: ["Default"] }],
                variants: [{ title: "Default", options: { Default: "Default" } }],
              },
            ],
          },
        });
        const feed3 = await api.get("/store/redirects", {
          headers: { "x-publishable-api-key": publishableKey },
          ...ok,
        });
        expect(pairs(feed3.data.redirects)).toEqual([
          { from_path: "/slug-prod-b", to_path: "/slug-prod-c" },
        ]);

        const deleteAudits = await audit.listAuditEntries({
          entity_type: "redirect",
          action: "redirect.delete",
        });
        expect(deleteAudits).toHaveLength(1);
        expect(deleteAudits[0]).toMatchObject({
          before: { from_path: "/slug-prod-a", to_path: "/slug-prod-c" },
        });

        // 4. Reverting C back to B breaks the cycle (no B → B or B → C → B): B → C is removed and C → B added.
        await updateProductsWorkflow(container).run({
          input: { selector: { id: productId }, update: { handle: "slug-prod-b" } },
        });
        const feed4 = await api.get("/store/redirects", {
          headers: { "x-publishable-api-key": publishableKey },
          ...ok,
        });
        expect(pairs(feed4.data.redirects)).toEqual([
          { from_path: "/slug-prod-c", to_path: "/slug-prod-b" },
        ]);
      });

      it("category handle change creates redirects for the category, child categories, and brand landing pages (issue 852)", async () => {
        const container = getContainer();
        const owner = await staffUser(container, "owner");
        const { publishableKey } = await seedStore(container, client!);

        const parentHandle = "cameras-root";
        const expectedBrands = ["dahua", "hikvision"];

        const {
          result: [parent],
        } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [{ name: "Parent Cat", handle: parentHandle, is_active: true }],
          },
        });
        await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              {
                name: "Child Cat",
                handle: "sub-dome",
                parent_category_id: parent!.id,
                is_active: true,
              },
            ],
          },
        });

        // The category's brand landing pages, as staff keep them in admin (issue 859).
        const brands = await container
          .resolve<BrandModuleService>(BRAND_MODULE)
          .createBrands(expectedBrands.map((handle) => ({ name: handle, handle })));
        await container.resolve<FilterPageModuleService>(FILTER_PAGE_MODULE).createFilterPages(
          brands.map((b) => ({
            category_id: parent!.id,
            brand_id: b.id,
            intro: { en: "Intro", bn: "ভূমিকা" },
          })),
        );

        // 1. Rename parent category via Admin HTTP route.
        const res = await api.post(
          `/admin/product-categories/${parent!.id}`,
          { handle: "security-cameras" },
          { headers: owner.headers, ...ok },
        );
        expect(res.status).toBe(200);

        const feed1 = await api.get("/store/redirects", {
          headers: { "x-publishable-api-key": publishableKey },
          ...ok,
        });
        expect(pairs(feed1.data.redirects)).toEqual(
          expect.arrayContaining([
            { from_path: `/${parentHandle}`, to_path: "/security-cameras" },
            { from_path: `/${parentHandle}/sub-dome`, to_path: "/security-cameras/sub-dome" },
            ...expectedBrands.map((b) => ({
              from_path: `/${parentHandle}/${b}`,
              to_path: `/security-cameras/${b}`,
            })),
          ]),
        );

        // 2. Rename parent a second time via workflow: all rules (parent, child, brand landing pages)
        //    collapse to one hop with zero chains.
        await updateProductCategoriesWorkflow(container).run({
          input: { selector: { id: parent!.id }, update: { handle: "video-cameras" } },
        });
        const feed2 = await api.get("/store/redirects", {
          headers: { "x-publishable-api-key": publishableKey },
          ...ok,
        });
        const byFrom = new Map(
          (feed2.data.redirects as { from_path: string; to_path: string }[]).map((r) => [
            r.from_path,
            r.to_path,
          ]),
        );
        expect(byFrom.get(`/${parentHandle}`)).toBe("/video-cameras");
        expect(byFrom.get("/security-cameras")).toBe("/video-cameras");
        expect(byFrom.get(`/${parentHandle}/sub-dome`)).toBe("/video-cameras/sub-dome");
        expect(byFrom.get("/security-cameras/sub-dome")).toBe("/video-cameras/sub-dome");
        for (const b of expectedBrands) {
          expect(byFrom.get(`/${parentHandle}/${b}`)).toBe(`/video-cameras/${b}`);
          expect(byFrom.get(`/security-cameras/${b}`)).toBe(`/video-cameras/${b}`);
        }
        // Invariant: no to_path is also a from_path (zero chains).
        for (const to of byFrom.values()) {
          expect(byFrom.has(to)).toBe(false);
        }

        // 3. Reusing the old category handle removes its redirect. The landing pages moved with
        //    their category, so their old URLs still redirect to them.
        await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [{ name: "Reused Cat", handle: parentHandle, is_active: true }],
          },
        });
        const feed3 = await api.get("/store/redirects", {
          headers: { "x-publishable-api-key": publishableKey },
          ...ok,
        });
        const afterReuse = new Set(
          (feed3.data.redirects as { from_path: string }[]).map((r) => r.from_path),
        );
        expect(afterReuse.has(`/${parentHandle}`)).toBe(false);
        for (const b of expectedBrands) {
          expect(afterReuse.has(`/${parentHandle}/${b}`)).toBe(true);
        }
        expect(afterReuse.has("/security-cameras")).toBe(true);

        // Audit entries recorded for category redirect creation, updates, and deletion.
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ entity_type: "redirect" });
        expect(
          entries.some((e) => e.action === "redirect.create" && e.actor_user_id === owner.user.id),
        ).toBe(true);
        expect(entries.some((e) => e.action === "redirect.update")).toBe(true);
        expect(entries.some((e) => e.action === "redirect.delete")).toBe(true);
      });

      it("rolls back automatic redirects if the audit write fails during a handle change (PR 1040 review)", async () => {
        const container = getContainer();
        const { publishableKey } = await seedStore(container, client!);

        const {
          result: [prod],
        } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Rollback Test Camera",
                handle: "rollback-slug-a",
                options: [{ title: "Default", values: ["Default"] }],
                variants: [{ title: "Default", options: { Default: "Default" } }],
              },
            ],
          },
        });

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const spy = jest
          .spyOn(audit, "createAuditEntries")
          .mockRejectedValue(new Error("simulated audit failure"));

        let caught: unknown;
        try {
          await updateProductsWorkflow(container).run({
            input: { selector: { id: prod!.id }, update: { handle: "rollback-slug-b" } },
          });
        } catch (err) {
          caught = err;
        } finally {
          spy.mockRestore();
        }
        expect(caught).toBeDefined();
        expect(String((caught as { message?: string })?.message ?? caught)).toContain(
          "simulated audit failure",
        );

        // Neither the redirect nor the handle rename may remain after the failed audit write.
        const feed = await api.get("/store/redirects", {
          headers: { "x-publishable-api-key": publishableKey },
          ...ok,
        });
        expect(feed.data.redirects).toEqual([]);
        const [after] = await container
          .resolve(Modules.PRODUCT)
          .listProducts({ id: prod!.id }, { select: ["id", "handle"] });
        expect(after?.handle).toBe("rollback-slug-a");
      });

      it("a draft on an old path keeps the redirect until the product is published (issue 1042)", async () => {
        const container = getContainer();
        const { publishableKey } = await seedStore(container, client!);
        const headers = { "x-publishable-api-key": publishableKey };

        const { result: renamed } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Draft Redirect Source",
                handle: "issue1042-from",
                options: [{ title: "Default", values: ["Default"] }],
                variants: [{ title: "Default", options: { Default: "Default" } }],
              },
            ],
          },
        });
        await updateProductsWorkflow(container).run({
          input: { selector: { id: renamed[0]!.id }, update: { handle: "issue1042-to" } },
        });

        const { result: draft } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Draft On Old Path",
                handle: "issue1042-from",
                options: [{ title: "Default", values: ["Default"] }],
                variants: [{ title: "Default", options: { Default: "Default" } }],
              },
            ],
          },
        });
        const whileDraft = await api.get("/store/redirects", { headers, ...ok });
        expect(pairs(whileDraft.data.redirects)).toEqual(
          expect.arrayContaining([{ from_path: "/issue1042-from", to_path: "/issue1042-to" }]),
        );

        await updateProductsWorkflow(container).run({
          input: { selector: { id: draft[0]!.id }, update: { status: "published" } },
        });
        const published = await api.get("/store/redirects", { headers, ...ok });
        const paths = (published.data.redirects as { from_path: string }[]).map((r) => r.from_path);
        expect(paths).not.toContain("/issue1042-from");
      });

      it("a 'gone' rule on a path a published product takes over is removed, and a draft keeps it (issue 517)", async () => {
        const container = getContainer();
        const { publishableKey } = await seedStore(container, client!);
        const headers = { "x-publishable-api-key": publishableKey };
        const gonePaths = async () => {
          const feed = await api.get("/store/redirects", { headers, ...ok });
          return (feed.data.redirects as { from_path: string; type: string }[])
            .filter((r) => r.type === "410")
            .map((r) => r.from_path);
        };
        const post = await api.post(
          "/admin/redirects",
          { from_path: "/gone-then-back", type: "410" },
          { headers: seo.headers, ...ok },
        );
        expect(post.status).toBe(201);
        expect(await gonePaths()).toEqual(["/gone-then-back"]);

        const product = (status: "draft" | "published") => ({
          products: [
            {
              title: "Back Again",
              handle: "gone-then-back",
              status,
              options: [{ title: "Default", values: ["Default"] }],
              variants: [{ title: "Default", options: { Default: "Default" } }],
            },
          ],
        });
        const {
          result: [draft],
        } = await createProductsWorkflow(container).run({ input: product("draft") });
        expect(await gonePaths()).toEqual(["/gone-then-back"]);

        await updateProductsWorkflow(container).run({
          input: { selector: { id: draft!.id }, update: { status: "published" } },
        });
        expect(await gonePaths()).toEqual([]);
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const removed = await audit.listAuditEntries({
          entity_id: post.data.redirect.id,
          action: "redirect.delete",
        });
        expect(removed).toHaveLength(1);
        expect(removed[0]).toMatchObject({ before: { type: "410", to_path: null } });
      });

      it("an inactive or hidden category keeps the redirect until it is public (issue 1042)", async () => {
        const container = getContainer();
        const { publishableKey } = await seedStore(container, client!);
        const headers = { "x-publishable-api-key": publishableKey };
        const pathsOf = async () => {
          const feed = await api.get("/store/redirects", { headers, ...ok });
          return (feed.data.redirects as { from_path: string }[]).map((r) => r.from_path);
        };

        const {
          result: [source],
        } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              { name: "Visibility Source", handle: "issue1042-cat-from", is_active: true },
            ],
          },
        });
        await updateProductCategoriesWorkflow(container).run({
          input: { selector: { id: source!.id }, update: { handle: "issue1042-cat-to" } },
        });

        const {
          result: [inactive],
        } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              { name: "Inactive On Old Path", handle: "issue1042-cat-from", is_active: false },
            ],
          },
        });
        expect(await pathsOf()).toContain("/issue1042-cat-from");

        await updateProductCategoriesWorkflow(container).run({
          input: { selector: { id: inactive!.id }, update: { is_active: true } },
        });
        expect(await pathsOf()).not.toContain("/issue1042-cat-from");

        const {
          result: [hiddenSource],
        } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              { name: "Hidden Source", handle: "issue1042-hidden-from", is_active: true },
            ],
          },
        });
        await updateProductCategoriesWorkflow(container).run({
          input: {
            selector: { id: hiddenSource!.id },
            update: { handle: "issue1042-hidden-to" },
          },
        });
        const {
          result: [hidden],
        } = await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              {
                name: "Hidden On Old Path",
                handle: "issue1042-hidden-from",
                is_active: true,
                is_internal: true,
              },
            ],
          },
        });
        expect(await pathsOf()).toContain("/issue1042-hidden-from");

        await updateProductCategoriesWorkflow(container).run({
          input: { selector: { id: hidden!.id }, update: { is_internal: false } },
        });
        expect(await pathsOf()).not.toContain("/issue1042-hidden-from");
      });
    });
  },
});
