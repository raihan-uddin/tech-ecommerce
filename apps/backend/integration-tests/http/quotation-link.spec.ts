import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { seedBuilderCatalogue } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// A quotation's share link (issue 1786): its own, withdrawn by staff, made anew, and the optional
// end. The builder is switched on for this backend only, as in builder-share.spec.ts.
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

// Something that happens between storing a new link and giving it to its quotation.
const afterStore: { run?: () => Promise<unknown> } = {};
jest.mock("../../src/lib/builder/share", () => {
  const actual = jest.requireActual("../../src/lib/builder/share");
  return {
    ...actual,
    storeShare: async (...args: unknown[]) => {
      const { run } = afterStore;
      afterStore.run = undefined;
      const stored = await actual.storeShare(...args);
      await run?.();
      return stored;
    },
  };
});

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const ADMIN = "/admin/quotations";
const SHARE = "/store/builder/cctv/share";
const PACKAGES = "/store/customers/me/packages";
const request = { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } };
const DAY = 86_400_000;

type Opts = { headers: Record<string, string>; validateStatus: () => boolean };
type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("quotation share links (issue 1786)", () => {
      let store: Record<string, string>;
      let variant: Record<string, string>;
      let sales: Opts & { user: { id: string } };
      let warehouse: Opts;
      let owner: Opts;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        variant = await seedBuilderCatalogue(container, seeded.salesChannelId);
        const as = async (role: string) => {
          const s = await staffUser(container, role);
          return { headers: s.headers, user: s.user, ...ok };
        };
        sales = await as("sales_showroom"); // demand.edit + customers.view
        warehouse = await as("warehouse_stock"); // demand.view only
        owner = await as("owner");
      });

      const word = ["quote", "link", "1786"].join("-");
      const pg = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as Pg;
      const svc = () => getContainer().resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
      const audits = (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action });
      const share = async () =>
        (await api.post(SHARE, { request }, { headers: store, ...ok })).data.code as string;
      const open = async (code: string) =>
        (await api.get(`${SHARE}/${code}`, { headers: store, ...ok })).status;
      const codeOf = async (id: string) =>
        (await pg().raw(`select share_code from quotation where id = ?`, [id])).rows[0]!
          .share_code as string | null;
      const withdraw = (id: string, who: Opts = sales, body: unknown = {}) =>
        api.post(`${ADMIN}/${id}/share-link/withdraw`, body, who);
      const create = (id: string, who: Opts = sales, body: unknown = {}) =>
        api.post(`${ADMIN}/${id}/share-link`, body, who);
      const period = (link_days: unknown) =>
        api.post("/admin/settings/quotations", { value: { link_days } }, owner);

      /** A customer who saved the package and asked for its quotation. */
      async function quoted(phone: string) {
        const { data } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: word,
        });
        await api.post(
          "/store/customers",
          { email: `${phone}@example.test`, first_name: "Karim" },
          { headers: { ...store, authorization: `Bearer ${data.token as string}` } },
        );
        const login = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password: word,
        });
        const me = {
          headers: { ...store, authorization: `Bearer ${login.data.token as string}` },
          ...ok,
        };
        const saved = await api.post(PACKAGES, { name: "Home kit", request }, me);
        const res = await api.post(
          `${PACKAGES}/${saved.data.package.id}/quote`,
          { locale: "en" },
          me,
        );
        expect(`${res.status} ${JSON.stringify(res.data).slice(0, 200)}`).toMatch(/^201 /);
        const id = res.data.quotation.id as string;
        const again = () =>
          api.post(`${PACKAGES}/${saved.data.package.id}/quote`, { locale: "en" }, me);
        return { id, me, again, code: (await codeOf(id))! };
      }
      /** The link quotations had before this issue: one per package, whoever shared it. */
      const olderLink = async (ids: string[]) => {
        const code = await share();
        for (const id of ids) await svc().updateQuotations({ id, share_code: code });
        return code;
      };

      it("each quotation has its own link: withdrawing one leaves every other link of the same package", async () => {
        const a = await quoted("01711178601");
        const b = await quoted("01711178602");
        const shopper = await share();
        expect(new Set([a.code, b.code, shopper]).size).toBe(3);

        const listed = (await api.get(`${ADMIN}/${a.id}`, warehouse)).data.quotation;
        expect(listed).toMatchObject({
          customer: null, // no customers.view
          can_share: true,
          share_link: { ends_at: null, ended: false, other_quotations: null },
        });
        expect(listed.share_link.url).toMatch(new RegExp(`/b/${a.code}$`));

        const res = await withdraw(a.id);
        expect(res.status).toBe(200);
        expect(res.data.quotation).toMatchObject({ status: "quoted", share_link: null });
        expect(await open(a.code)).toBe(404);
        expect(await open(b.code)).toBe(200);
        expect(await open(shopper)).toBe(200);
        // Soft-deleted, not gone.
        const { rows } = await pg().raw(`select deleted_at from shared_package where code = ?`, [
          a.code,
        ]);
        expect(rows[0]!.deleted_at).toBeTruthy();

        // Audited once, without the code (whoever has it can open the link).
        const [entry, ...more] = await audits("quotation.share_link.withdraw");
        expect(more).toHaveLength(0);
        expect(entry).toMatchObject({
          entity_id: a.id,
          actor_user_id: sales.user.id,
          after: { share_link: false, other_quotations: [] },
        });
        expect(JSON.stringify(entry)).not.toContain(a.code);
        // Again: nothing to withdraw, nothing written.
        expect((await withdraw(a.id)).status).toBe(400);
        expect(await audits("quotation.share_link.withdraw")).toHaveLength(1);
      });

      it("a new link: a new code with the quotation's own parts and prices; one that works is kept", async () => {
        const a = await quoted("01711178603");
        // It still works: kept, and nothing is written.
        expect((await create(a.id)).status).toBe(200);
        expect(await codeOf(a.id)).toBe(a.code);
        expect(await audits("quotation.share_link.create")).toHaveLength(0);

        const before = (await api.get(`${SHARE}/${a.code}`, { headers: store })).data.share;
        await withdraw(a.id);
        // Two staff at once: one link, one entry.
        const [one, two] = await Promise.all([create(a.id), create(a.id)]);
        expect([one!.status, two!.status]).toEqual([200, 200]);
        const code = (await codeOf(a.id))!;
        expect(code).not.toBe(a.code);
        expect(one!.data.quotation.share_link.url).toMatch(new RegExp(`/b/${code}$`));
        expect(two!.data.quotation.share_link.url).toBe(one!.data.quotation.share_link.url);
        expect(await audits("quotation.share_link.create")).toHaveLength(1);
        const after = (await api.get(`${SHARE}/${code}`, { headers: store })).data.share;
        expect(after.shared).toEqual(before.shared);
        expect(after.request).toEqual(before.request);
        expect(await open(a.code)).toBe(404);
      });

      it("asking again gives a quotation whose link opens: the old one only while its own does", async () => {
        const a = await quoted("01711178610");
        const same = await a.again();
        expect(same.data.quotation.id).toBe(a.id);

        await withdraw(a.id);
        const second = (await a.again()).data.quotation.id as string;
        expect(second).not.toBe(a.id);
        expect(await open((await codeOf(second))!)).toBe(200);
        // Staff made a new link: the PDF already made still has the withdrawn one.
        await withdraw(second);
        await create(second);
        const third = (await a.again()).data.quotation.id as string;
        expect([a.id, second]).not.toContain(third);
        expect((await a.again()).data.quotation.id).toBe(third);
      });

      it("a cancelled quotation gets no new link; its link can still be withdrawn", async () => {
        const a = await quoted("01711178611");
        expect((await api.post(`${ADMIN}/${a.id}/cancel`, {}, sales)).status).toBe(200);
        expect((await api.get(`${ADMIN}/${a.id}`, sales)).data.quotation.can_share).toBe(false);
        expect((await withdraw(a.id)).status).toBe(200);
        const refused = await create(a.id);
        expect(refused.status).toBe(400);
        expect(refused.data.message).toBe("A cancelled quotation cannot have a new share link.");
        expect(await codeOf(a.id)).toBeNull();
      });

      it("cancelled while the new link is made: no link is left that works", async () => {
        const a = await quoted("01711178617");
        await withdraw(a.id);
        afterStore.run = () => api.post(`${ADMIN}/${a.id}/cancel`, {}, sales);
        const refused = await create(a.id);
        expect(afterStore.run).toBeUndefined();
        expect([refused.status, refused.data.message]).toEqual([
          400,
          "A cancelled quotation cannot have a new share link.",
        ]);
        expect(await codeOf(a.id)).toBeNull();
        const { rows } = await pg().raw(
          `select code, deleted_at, fingerprint from shared_package order by created_at`,
        );
        expect(rows).toHaveLength(2); // the first one and the one made just now
        for (const r of rows) {
          expect(r.deleted_at).toBeTruthy();
          expect(r.fingerprint).toMatch(/^withdrawn:/);
          expect(await open(r.code as string)).toBe(404);
        }
        expect(await audits("quotation.share_link.create")).toHaveLength(0);
      });

      it("a change that cannot be recorded does not happen, and works when tried again", async () => {
        const a = await quoted("01711178612");
        const refuse = (action: string) =>
          pg().raw(
            `alter table audit_entry add constraint test_1786 check (action <> '${action}') not valid`,
          );
        const allow = () => pg().raw(`alter table audit_entry drop constraint test_1786`);

        await refuse("quotation.share_link.withdraw");
        expect((await withdraw(a.id)).status).toBe(500);
        expect(await open(a.code)).toBe(200);
        expect(await codeOf(a.id)).toBe(a.code);
        await allow();
        expect((await withdraw(a.id)).status).toBe(200);

        await refuse("quotation.share_link.create");
        expect((await create(a.id)).status).toBe(500);
        expect(await codeOf(a.id)).toBeNull();
        await allow();
        expect((await create(a.id)).status).toBe(200);
        expect(await open((await codeOf(a.id))!)).toBe(200);
        for (const what of ["withdraw", "create"]) {
          expect(await audits(`quotation.share_link.${what}`)).toHaveLength(1);
        }
      });

      it("erasing a customer ends the links of their quotations, not one another customer has too", async () => {
        const a = await quoted("01711178613");
        const b = await quoted("01711178614");
        const c = await quoted("01711178615");
        const older = await olderLink([b.id, c.id]);
        const erase = async (me: Opts) => {
          const { data } = await api.get("/store/customers/me", me);
          const res = await api.post(
            `/admin/customers/${data.customer.id}/erase`,
            { confirm: "ERASE" },
            owner,
          );
          expect(`${res.status} ${JSON.stringify(res.data)}`).toMatch(/^200 /);
          return res.data.erased;
        };
        expect(await erase(a.me)).toMatchObject({ quotations: 1, quotation_links: 1 });
        expect(await open(a.code)).toBe(404);
        expect(await open(older)).toBe(200);

        expect(await erase(b.me)).toMatchObject({ quotations: 1, quotation_links: 0 });
        expect(await open(older)).toBe(200);
        expect(await codeOf(c.id)).toBe(older);
      });

      it("Builder insights counts links of shoppers only, and none that was withdrawn", async () => {
        const shared = async () =>
          (await api.get("/admin/builder/insights", owner)).data.records.shared_links as number;
        const a = await quoted("01711178616");
        expect(await shared()).toBe(0);
        await withdraw(a.id);
        expect(await shared()).toBe(0);
        await olderLink([a.id]);
        expect(await shared()).toBe(1);
        await withdraw(a.id);
        expect(await shared()).toBe(0);
      });

      it.each([
        ["as it is (live rows only)", false],
        ["over withdrawn rows too", true],
      ])(
        "a withdrawn code never comes back when the same package is shared again; unique index %s",
        async (_name, whole) => {
          if (whole) {
            for (const c of ["code", "fingerprint"]) {
              await pg().raw(`drop index "IDX_shared_package_${c}_unique"`);
              await pg().raw(
                `create unique index "IDX_shared_package_${c}_unique" on shared_package (${c})`,
              );
            }
          }
          const a = await quoted("01711178604");
          const b = await quoted("01711178605");
          const old = await olderLink([a.id, b.id]);
          expect(
            (await api.get(`${ADMIN}/${a.id}`, sales)).data.quotation.share_link,
          ).toMatchObject({ other_quotations: 1 });

          // An older link is shared: both quotations lose it, and the entry says which.
          expect((await withdraw(a.id)).status).toBe(200);
          expect(await codeOf(b.id)).toBeNull();
          expect((await audits("quotation.share_link.withdraw"))[0]!.after).toMatchObject({
            other_quotations: [b.id],
          });
          expect(await open(old)).toBe(404);

          // The same package again, by a shopper, by staff and by a new quotation.
          const shopper = await share();
          expect((await create(a.id)).status).toBe(200);
          const c = await quoted("01711178606");
          const codes = [shopper, (await codeOf(a.id))!, c.code];
          expect(new Set([old, ...codes]).size).toBe(4);
          for (const code of codes) expect(await open(code)).toBe(200);
          expect(await open(old)).toBe(404);

          // Withdrawn and made again, twice over: still a new code each time.
          await withdraw(a.id);
          await create(a.id);
          await withdraw(a.id);
          await create(a.id);
          const last = (await codeOf(a.id))!;
          expect([old, ...codes]).not.toContain(last);
          expect(await open(last)).toBe(200);
          expect(await open(codes[1]!)).toBe(404);
        },
      );

      it("permissions and validation: demand.edit only, no body fields, a quotation with a link", async () => {
        const a = await quoted("01711178607");
        for (const call of [withdraw, create]) {
          expect((await call(a.id, warehouse)).status).toBe(403);
          expect((await call(a.id, a.me)).status).toBe(401);
          expect((await call(a.id, sales, { code: a.code })).status).toBe(400);
          expect((await call("quo_missing")).status).toBe(404);
        }
        expect(await open(a.code)).toBe(200);

        // A staff quotation's PDF opens the account: it never has a link.
        const { data } = await api.get("/store/customers/me", a.me);
        const staff = await api.post(
          ADMIN,
          {
            customer_id: data.customer.id,
            title: "Office",
            locale: "en",
            lines: [{ variant_id: variant.cam, quantity: 1 }],
          },
          sales,
        );
        expect(staff.data.quotation).toMatchObject({ share_link: null, can_share: false });
        expect((await create(staff.data.quotation.id)).status).toBe(400);
        expect((await withdraw(staff.data.quotation.id)).status).toBe(400);
      });

      it("the end period: off by default, counted before it is saved, only for a quotation's own link", async () => {
        const a = await quoted("01711178608");
        const b = await quoted("01711178609");
        const older = await olderLink([b.id]);
        const past = (days: number) => new Date(Date.now() - days * DAY);
        for (const { id } of [a, b]) {
          await svc().updateQuotations({ id, expires_at: past(40) });
        }
        await pg().raw(`update shared_package set created_at = ?`, [past(47)]);
        expect(await open(a.code)).toBe(200);

        const ending = (days: unknown, who: Opts = owner) =>
          api.get(`/admin/quotation-links/ending?days=${String(days)}`, who);
        expect((await ending(30)).data).toEqual({ count: 1 });
        expect((await ending(41)).data).toEqual({ count: 0 });
        for (const bad of ["", 0, 366, "x"]) expect((await ending(bad)).status).toBe(400);
        expect((await ending(30, warehouse)).status).toBe(403);
        // Counting saved nothing.
        expect(await open(a.code)).toBe(200);

        for (const bad of [0, 366, 1.5, "30"]) expect((await period(bad)).status).toBe(400);
        expect((await period(41)).status).toBe(200);
        expect(await open(a.code)).toBe(200);
        expect((await ending(30)).data).toEqual({ count: 1 });
        expect((await period(30)).status).toBe(200);
        expect(await open(a.code)).toBe(404);
        // A link others may have shared does not end this way.
        expect(await open(older)).toBe(200);
        expect((await ending(20)).data).toEqual({ count: 0 }); // already ended
        const view = (await api.get(`${ADMIN}/${a.id}`, sales)).data.quotation.share_link;
        expect(view.ended).toBe(true);

        // A new link on the old quotation gets the whole period, and the ended code is gone.
        expect((await create(a.id)).data.quotation.share_link.ended).toBe(false);
        const fresh = (await codeOf(a.id))!;
        expect(await open(fresh)).toBe(200);
        expect((await period(null)).status).toBe(200);
        expect(await open(a.code)).toBe(404);
        expect(await open(fresh)).toBe(200);
      });
    });
  },
});
