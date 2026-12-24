import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  pruneSharedPackages,
  SHARED_PACKAGE_RETENTION_MONTHS,
} from "../../src/jobs/prune-shared-packages";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { BACKFILL_QUOTATION_SHARE_CODE_SQL } from "../../src/modules/builder-account/backfill-share-code";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { seedBuilderCatalogue } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(300 * 1000);

// Cleanup of shared package links (issue 1589): `last_viewed_at` is written at most once a day
// when a link is opened or shared again, and the nightly job deletes links not used for
// SHARED_PACKAGE_RETENTION_MONTHS, except those a quotation (`quotation.share_code`) or a saved
// package still points at.
jest.mock("../../src/lib/client", () => {
  const actual = jest.requireActual("../../src/lib/client");
  const [first] = jest.requireActual("../helpers/clients").loadAllClients();
  return {
    ...actual,
    loadClient: async (id?: string) => {
      const c = await actual.loadClient(id || first.id);
      return { ...c, features: { ...c.features, packageBuilder: true, installation: true } };
    },
  };
});

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const SHARE = "/store/builder/cctv/share";
const PACKAGES = "/store/customers/me/packages";
const request = { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } };
const DAY = 86_400_000;

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("shared package cleanup (issue 1589)", () => {
      let headers: Record<string, string>;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        headers = { "x-publishable-api-key": seeded.publishableKey };
        await seedBuilderCatalogue(container, seeded.salesChannelId);
      });

      const pg = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as Pg;
      const svc = () => getContainer().resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
      const share = () => api.post(SHARE, { request }, { headers, ...ok });
      const view = (code: string) => api.get(`${SHARE}/${code}`, { headers, ...ok });
      const viewedAt = async (code: string) => {
        const { rows } = await pg().raw(
          `select last_viewed_at from shared_package where code = ?`,
          [code],
        );
        const at = rows[0]!.last_viewed_at as Date | null;
        return at ? at.getTime() : null;
      };
      const setViewed = (code: string, at: Date) =>
        pg().raw(`update shared_package set last_viewed_at = ? where code = ?`, [at, code]);
      const monthsAgo = (months: number) => {
        const d = new Date();
        d.setUTCMonth(d.getUTCMonth() - months);
        return d;
      };
      const stale = () => monthsAgo(SHARED_PACKAGE_RETENTION_MONTHS + 1);
      /** A stored link nobody made through a route: its own package, lines and total. */
      const row = async (n: number, last_viewed_at: Date | null, created_at = new Date()) => {
        const made = await svc().createSharedPackages({
          code: `code-${n}`.padEnd(22, "x"),
          fingerprint: `fingerprint-${n}`,
          request: { answers: { place: "shop", cameras: { indoor: n, outdoor: 0 } } },
          total_at_share: 1000 + n,
          lines_at_share: [{ variant_id: `variant_${n}`, quantity: n }] as unknown as Record<
            string,
            unknown
          >,
          last_viewed_at,
        });
        await pg().raw(`update shared_package set created_at = ? where id = ?`, [
          created_at,
          made.id,
        ]);
        return made;
      };
      const audits = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "shared_package.prune" });

      it("notes a view at most once a day, and a share of the same package counts as a view", async () => {
        const { code } = (await share()).data;
        // Opened on the day it was made: nothing is written.
        expect(await viewedAt(code)).toBeNull();
        expect((await view(code)).status).toBe(200);
        expect((await share()).data.code).toBe(code);
        expect(await viewedAt(code)).toBeNull();

        // Made two days ago and never opened: the first view notes it.
        await pg().raw(`update shared_package set created_at = ? where code = ?`, [
          new Date(Date.now() - 2 * DAY),
          code,
        ]);
        expect((await view(code)).status).toBe(200);
        expect(Date.now() - (await viewedAt(code))!).toBeLessThan(60_000);

        // Last noted two days ago: the next view notes it, the one after does not.
        await setViewed(code, new Date(Date.now() - 2 * DAY));
        expect((await view(code)).status).toBe(200);
        const noted = await viewedAt(code);
        expect(Date.now() - noted!).toBeLessThan(60_000);
        expect((await view(code)).status).toBe(200);
        expect((await view(code)).status).toBe(200);
        expect(await viewedAt(code)).toBe(noted);

        // Under a day since the last note: still nothing.
        const recent = new Date(Date.now() - DAY + 60_000);
        await setViewed(code, recent);
        await view(code);
        expect(await viewedAt(code)).toBe(recent.getTime());

        // Sharing the same package again hands out this code again: noted, by the same rule.
        await setViewed(code, new Date(Date.now() - 3 * DAY));
        expect((await share()).data.code).toBe(code);
        const reshared = await viewedAt(code);
        expect(Date.now() - reshared!).toBeLessThan(60_000);
        expect((await share()).data.code).toBe(code);
        expect(await viewedAt(code)).toBe(reshared);

        // An unknown code writes nothing and stays a 404.
        expect((await view("A".repeat(22))).status).toBe(404);
      });

      it("deletes links not opened for the retention; a link still opened survives; a second run changes nothing", async () => {
        // Opened last week, though made long ago.
        const { code: used } = (await share()).data;
        await pg().raw(`update shared_package set created_at = ? where code = ?`, [
          monthsAgo(30),
          used,
        ]);
        await setViewed(used, stale());
        expect((await view(used)).status).toBe(200);

        const old = await row(1, stale());
        // Never opened, and made before the retention.
        const older = await row(2, null, monthsAgo(40));
        // Never opened, made today: kept.
        const fresh = await row(4, null);
        // One day inside the retention: kept.
        const edge = await row(
          3,
          new Date(monthsAgo(SHARED_PACKAGE_RETENTION_MONTHS).getTime() + DAY),
        );

        // A batch of one: the job goes on until nothing is left to delete.
        expect(await pruneSharedPackages(getContainer(), new Date(), 1)).toBe(2);

        expect((await view(used)).status).toBe(200);
        expect((await view(edge.code)).status).toBe(200);
        expect((await view(fresh.code)).status).toBe(200);
        // A deleted code is a plain 404, and the row is gone (not soft-deleted).
        expect((await view(old.code)).status).toBe(404);
        expect((await view(older.code)).status).toBe(404);
        const { rows } = await pg().raw(`select code from shared_package order by code`);
        expect(rows.map((r) => r.code).sort()).toEqual([used, edge.code, fresh.code].sort());

        // Audited once, as the system, with the count and nothing else about the links.
        const [entry, ...more] = await audits();
        expect(more).toHaveLength(0);
        expect(entry).toMatchObject({
          source: "system",
          actor_user_id: null,
          entity_type: "shared_package",
          after: { deleted: 2, retention_months: SHARED_PACKAGE_RETENTION_MONTHS },
        });

        // Again: nothing to delete, nothing written.
        expect(await pruneSharedPackages(getContainer())).toBe(0);
        expect(await audits()).toHaveLength(1);
        expect((await pg().raw(`select 1 from shared_package`)).rows).toHaveLength(3);
      });

      it("a link deleted while the same package is shared again is made anew (issue 1710)", async () => {
        const { code: old } = (await share()).data;
        await setViewed(old, stale());
        // The cleanup runs right after the share has found the old link.
        const list = svc().listSharedPackages.bind(svc());
        const spy = jest.spyOn(svc(), "listSharedPackages").mockImplementationOnce(async (...a) => {
          const found = await list(...a);
          expect(found).toHaveLength(1);
          expect(await pruneSharedPackages(getContainer())).toBe(1);
          return found;
        });
        const again = await share();
        spy.mockRestore();
        expect(again.data.code).not.toBe(old);
        expect((await view(again.data.code)).status).toBe(200);
        // The other order: once shared again, the link is safe from the cleanup.
        await setViewed(again.data.code, stale());
        expect((await share()).data.code).toBe(again.data.code);
        expect(await pruneSharedPackages(getContainer())).toBe(0);
      });

      it("never deletes a link that a quotation or a saved package points at", async () => {
        // A customer saves a package and asks for a quotation: its PDF's QR code is a shared link.
        const phone = "01711158901";
        const word = ["share", "prune", "1589"].join("-");
        const { data } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: word,
        });
        await api.post(
          "/store/customers",
          { email: `${phone}@example.test` },
          { headers: { ...headers, authorization: `Bearer ${data.token as string}` } },
        );
        const login = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password: word,
        });
        const me = {
          headers: { ...headers, authorization: `Bearer ${login.data.token as string}` },
          ...ok,
        };
        const saved = await api.post(PACKAGES, { name: "Home kit", request }, me);
        expect(saved.status).toBe(201);
        const quoted = await api.post(
          `${PACKAGES}/${saved.data.package.id}/quote`,
          { locale: "en" },
          me,
        );
        expect(`${quoted.status} ${JSON.stringify(quoted.data).slice(0, 200)}`).toMatch(/^201 /);
        const [quoteLink] = await svc().listSharedPackages({});
        expect(quoteLink).toBeTruthy();
        // The quotation keeps the code its PDF's QR opens: a real reference, not a guess.
        const codeOf = async (number: string) =>
          (await pg().raw(`select share_code from quotation where number = ?`, [number])).rows[0]!
            .share_code;
        const number = quoted.data.quotation.number as string;
        expect(await codeOf(number)).toBe(quoteLink!.code);

        // The migration's data step gives quotations made before the column their code, by the
        // lines and total they share with the link; a staff quotation has no link; twice is once.
        const [stored] = await svc().listQuotations({ number });
        await svc().createQuotations({
          number: "Q-2026-99999",
          customer_id: stored!.customer_id,
          title: "Staff quote",
          source: "staff",
          lines: stored!.lines,
          subtotal: stored!.subtotal,
          total: stored!.total,
          quoted_at: new Date(),
          expires_at: new Date(),
        });
        await pg().raw(`update quotation set share_code = null`);
        await pg().raw(BACKFILL_QUOTATION_SHARE_CODE_SQL);
        await pg().raw(BACKFILL_QUOTATION_SHARE_CODE_SQL);
        expect(await codeOf(number)).toBe(quoteLink!.code);
        expect(await codeOf("Q-2026-99999")).toBeNull();

        // The reference does not depend on what the quotation holds.
        await pg().raw(`update quotation set lines = '[]'::jsonb, total = 1 where number = ?`, [
          number,
        ]);

        // The saved package is deleted: the quotation alone still keeps the link.
        const gone = await api.delete(`${PACKAGES}/${saved.data.package.id}`, me);
        expect(gone.status).toBe(200);

        // Another customer's saved package, with no quotation, and a link to the same package.
        const kept = await row(5, stale());
        await svc().createSavedPackages({
          customer_id: "cus_other",
          name: "Shop kit",
          request: kept.request,
          total_at_save: 1,
          lines_at_save: [] as unknown as Record<string, unknown>,
          status_at_save: "ok",
        });
        const plain = await row(6, stale());
        await pg().raw(`update shared_package set last_viewed_at = ?`, [stale()]);

        expect(await pruneSharedPackages(getContainer())).toBe(1);
        expect((await view(quoteLink!.code)).status).toBe(200);
        expect((await view(kept.code)).status).toBe(200);
        expect((await view(plain.code)).status).toBe(404);

        // Once the quotation and the saved package are deleted, the links go on the next run.
        await pg().raw(`update shared_package set last_viewed_at = ?`, [stale()]);
        await pg().raw(`update quotation set deleted_at = now()`);
        await pg().raw(`update saved_package set deleted_at = now()`);
        expect(await pruneSharedPackages(getContainer())).toBe(2);
      });
    });
  },
});
