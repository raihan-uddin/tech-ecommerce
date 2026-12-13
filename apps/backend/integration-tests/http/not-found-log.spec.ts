import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  createProductCategoriesWorkflow,
  createProductsWorkflow,
} from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { resetNotFoundCandidates } from "../../src/api/admin/redirects/not-found/route";
import { pruneNotFoundLog } from "../../src/jobs/prune-not-found-log";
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
    describe("404 log and redirect suggestions (issue 517)", () => {
      let seo: Awaited<ReturnType<typeof staffUser>>;
      let storeHeaders: Record<string, string>;

      beforeEach(async () => {
        resetNotFoundCandidates();
        await seedRoles(getContainer());
        seo = await staffUser(getContainer(), "content_seo");
        const { publishableKey } = await seedStore(getContainer(), client!);
        storeHeaders = { "x-publishable-api-key": publishableKey };
      });

      const hit = (path: string, referrer?: string) =>
        api.post("/store/not-found", { path, referrer }, { headers: storeHeaders, ...ok });
      const rows = async () =>
        (
          await (
            getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
              raw: (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
            }
          ).raw("select path, day, count, referrer from not_found_hit order by path")
        ).rows;
      const list = (query = "", headers = seo.headers) =>
        api.get(`/admin/redirects/not-found${query}`, { headers, ...ok });

      it("counts a missing path once per page view, per day: path and referrer host only", async () => {
        expect((await hit("/Old-Cameras/", "https://www.google.com/search?q=my+name")).status).toBe(
          202,
        );
        expect((await hit("/bn/old-cameras", "https://l.facebook.com/l.php?u=x")).status).toBe(202);
        expect((await hit("/old-cameras")).status).toBe(202); // no referrer: keeps the last host
        const found = await rows();
        expect(found).toEqual([
          {
            path: "/old-cameras",
            day: new Date().toISOString().slice(0, 10),
            count: 3,
            referrer: "l.facebook.com",
          },
        ]);
      });

      it("does not log files, machinery, queries, the home page or junk, and answers the same", async () => {
        for (const path of [
          "/wp-login.php",
          "/images/a.png",
          "/api/revalidate",
          "/_next/x",
          "/",
          "/x?id=5",
          "https://evil.example.test/x",
          "/%E0%A4%A",
        ]) {
          expect({ path, status: (await hit(path)).status }).toEqual({ path, status: 202 });
        }
        expect(await rows()).toEqual([]);
        // The body is checked: unknown fields and a missing path are refused.
        expect(
          (
            await api.post(
              "/store/not-found",
              { path: "/x", ip: "1.2.3.4" },
              { headers: storeHeaders, ...ok },
            )
          ).status,
        ).toBe(400);
        expect(
          (await api.post("/store/not-found", {}, { headers: storeHeaders, ...ok })).status,
        ).toBe(400);
        // A store route needs the publishable key.
        expect((await api.post("/store/not-found", { path: "/x" }, ok)).status).toBe(400);
      });

      it("is rate limited per visitor address", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 32; i++) {
          statuses.push(
            (
              await api.post(
                "/store/not-found",
                { path: `/probe-${i}` },
                { headers: { ...storeHeaders, "x-forwarded-for": "203.0.113.9" }, ...ok },
              )
            ).status,
          );
        }
        expect(statuses.slice(0, 30).every((s) => s === 202)).toBe(true);
        expect(statuses.slice(30)).toEqual([429, 429]);
        // Another visitor is not affected.
        expect(
          (
            await api.post(
              "/store/not-found",
              { path: "/probe-x" },
              { headers: { ...storeHeaders, "x-forwarded-for": "203.0.113.10" }, ...ok },
            )
          ).status,
        ).toBe(202);
      });

      it("admin list: most asked first, with a suggestion, without paths that have a rule; dismiss is audited; RBAC", async () => {
        const container = getContainer();
        await createProductCategoriesWorkflow(container).run({
          input: {
            product_categories: [
              { name: "IP Camera", handle: "ip-camera", is_active: true },
              { name: "Wifi Router", handle: "wifi-router", is_active: true },
            ],
          },
        });
        await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Hikvision DS-2CD2143G2-I",
                handle: "hikvision-ds-2cd2143g2-i",
                status: "published",
                options: [{ title: "Default", values: ["Default"] }],
                variants: [{ title: "Default", options: { Default: "Default" } }],
              },
            ],
          },
        });
        for (let i = 0; i < 3; i++) await hit("/old/ip-camra", "https://www.google.com/");
        await hit("/hikvision-ds-2cd2143g2");
        await hit("/hikvision-ds-2cd2143g2");
        await hit("/totally-unrelated-page");
        await hit("/already-handled");
        expect(
          (
            await api.post(
              "/admin/redirects",
              { from_path: "/already-handled", type: "410" },
              { headers: seo.headers, ...ok },
            )
          ).status,
        ).toBe(201);

        const all = await list();
        expect(all.status).toBe(200);
        expect(all.data.days).toBe(90);
        const entries = all.data.entries as {
          path: string;
          hits: number;
          referrer: string | null;
          suggestion: { path: string; kind: string } | null;
        }[];
        expect(entries.map((e) => e.path)).toEqual([
          "/old/ip-camra",
          "/hikvision-ds-2cd2143g2",
          "/totally-unrelated-page",
        ]);
        expect(entries[0]).toMatchObject({
          hits: 3,
          referrer: "www.google.com",
          suggestion: { path: "/ip-camera", kind: "category" },
        });
        expect(entries[1]!.suggestion).toMatchObject({
          path: "/hikvision-ds-2cd2143g2-i",
          kind: "product",
        });
        expect(entries[2]!.suggestion).toBeNull();
        expect((await list("?q=hikvision")).data.entries).toHaveLength(1);

        // One click: the suggestion becomes a 301 through the normal route; the path leaves the list.
        const created = await api.post(
          "/admin/redirects",
          { from_path: "/old/ip-camra", to_path: "/ip-camera" },
          { headers: seo.headers, ...ok },
        );
        expect(created.status).toBe(201);
        expect((await list()).data.entries.map((e: { path: string }) => e.path)).toEqual([
          "/hikvision-ds-2cd2143g2",
          "/totally-unrelated-page",
        ]);

        // Dismiss removes the path from the log, audited without anything personal.
        const dismissed = await api.post(
          "/admin/redirects/not-found",
          { path: "/totally-unrelated-page/" },
          { headers: seo.headers, ...ok },
        );
        expect(dismissed.status).toBe(200);
        expect((await list()).data.entries.map((e: { path: string }) => e.path)).toEqual([
          "/hikvision-ds-2cd2143g2",
        ]);
        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entriesAudit = await audit.listAuditEntries({ action: "redirect.not_found.dismiss" });
        expect(entriesAudit).toHaveLength(1);
        expect(entriesAudit[0]).toMatchObject({
          actor_user_id: seo.user.id,
          entity_id: "/totally-unrelated-page",
        });
        expect(
          (
            await api.post(
              "/admin/redirects/not-found",
              { path: "x" },
              { headers: seo.headers, ...ok },
            )
          ).status,
        ).toBe(400);

        // Roles: the Writer reads, cannot dismiss; no role or no session gets nothing.
        const writer = await staffUser(container, "writer");
        expect((await list("", writer.headers)).status).toBe(200);
        expect(
          (
            await api.post(
              "/admin/redirects/not-found",
              { path: "/x" },
              { headers: writer.headers, ...ok },
            )
          ).status,
        ).toBe(403);
        const orders = await staffUser(container, "order_manager");
        expect((await list("", orders.headers)).status).toBe(403);
        expect((await api.get("/admin/redirects/not-found", ok)).status).toBe(401);
      });

      it("the daily job deletes rows older than 90 days and keeps the rest", async () => {
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
          raw: (sql: string, b?: unknown[]) => Promise<unknown>;
        };
        const iso = (daysAgo: number) =>
          new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
        for (const [id, path, d] of [
          ["nfh_old", "/old-hit", iso(120)],
          ["nfh_edge", "/edge-hit", iso(89)],
        ] as const) {
          await pg.raw(
            "insert into not_found_hit (id, path, day, count, last_seen) values (?, ?, ?, 1, now())",
            [id, path, d],
          );
        }
        await hit("/fresh-hit");
        expect(await pruneNotFoundLog(getContainer())).toBe(1);
        expect((await rows()).map((r) => r.path)).toEqual(["/edge-hit", "/fresh-hit"]);
      });
    });
  },
});
