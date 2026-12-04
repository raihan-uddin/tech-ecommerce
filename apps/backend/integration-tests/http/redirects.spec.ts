import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };
const [client] = loadAllClients();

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
            { from_path: "/old-cameras", to_path: "/cctv-camera" },
            { from_path: "/Old-NVR", to_path: "/recorder/nvr" },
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
    });
  },
});
