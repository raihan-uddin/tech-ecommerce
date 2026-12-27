import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { updateProductVariantsWorkflow } from "@medusajs/medusa/core-flows";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { pruneSharedPackages } from "../../src/jobs/prune-shared-packages";
import { resetBuilderCache } from "../../src/lib/builder";
import { customerActor } from "../../src/lib/builder/account";
import { resetRenderWindow } from "../../src/lib/builder/quote";
import { erasePersonalData, exportPersonalData } from "../../src/lib/personal-data";
import { newQuotationLink, withdrawQuotationLink } from "../../src/lib/quotation-link";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { BUILDER_ACCOUNT_MODULE } from "../../src/modules/builder-account";
import { Migration20261225030000 } from "../../src/modules/builder-account/migrations/Migration20261225030000";
import type BuilderAccountModuleService from "../../src/modules/builder-account/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { PRICING_EXTRAS_MODULE } from "../../src/modules/pricing-extras";
import type PricingExtrasModuleService from "../../src/modules/pricing-extras/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import {
  seedBuilderCatalogue,
  seedDoorProducts,
  setPackageBuilderSwitch,
} from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(300 * 1000);

// Packages of the Security builder saved, shared and quoted (issue 609): each row is priced by its
// own builder, the fire and escape door question is asked every time a quotation is made, and a
// lock that is out of stock is asked for, never charged.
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

// Something that happens in another tab while a quotation's PDF is being made.
const duringPdf: { run?: () => Promise<unknown> } = {};
jest.mock("../../src/lib/builder/quote-pdf", () => {
  const actual = jest.requireActual("../../src/lib/builder/quote-pdf");
  return {
    ...actual,
    quotePdf: async (...args: unknown[]) => {
      const { run } = duringPdf;
      duringPdf.run = undefined;
      await run?.();
      return actual.quotePdf(...args);
    },
  };
});

// Something that happens while a package is being put into the cart, which then fails.
const failAdd: { run?: () => Promise<unknown> } = {};
jest.mock("../../src/lib/builder/cart-package", () => {
  const actual = jest.requireActual("../../src/lib/builder/cart-package");
  return {
    ...actual,
    addPackage: async (...args: unknown[]) => {
      const { run } = failAdd;
      if (!run) return actual.addPackage(...args);
      failAdd.run = undefined;
      await run();
      throw new Error("stopped by the test");
    },
  };
});

// The next audit entry of this action fails, as when the request stops inside its transaction.
const failAudit: { action?: string } = {};
jest.mock("../../src/lib/audit/record", () => {
  const actual = jest.requireActual("../../src/lib/audit/record");
  return {
    ...actual,
    recordAuditInTransaction: async (...args: [unknown, { action: string }, ...unknown[]]) => {
      if (args[1].action !== failAudit.action) return actual.recordAuditInTransaction(...args);
      failAudit.action = undefined;
      throw new Error("stopped by the test");
    },
  };
});

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PACKAGES = "/store/customers/me/packages";
const QUOTES = "/store/customers/me/quotations";
const SHARE = "/store/builder/share";
/** A wooden door: its lock is out of stock. A metal door: its lock is in stock. */
const door = (type: string, escape_door = false) => ({
  answers: { place: "office", purpose: "access", doors: [{ type, count: 1 }], escape_door },
});
const attendance = { answers: { place: "office", purpose: "attendance" } };
const cctv = { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } };
const contact = { name: "Asha", phone: "01700000001" };

type Opts = { headers: Record<string, string>; validateStatus: () => boolean };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers are read as plain JSON
type Json = any;
type Res = { status: number; data: Json };
type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Json[] }>;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Security packages in the account (issue 609)", () => {
      let guest: Opts;
      let regionId: string;
      let variant: Awaited<ReturnType<typeof seedDoorProducts>>;

      beforeEach(async () => {
        resetRateLimits();
        resetRenderWindow();
        duringPdf.run = undefined;
        failAudit.action = undefined;
        failAdd.run = undefined;
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        guest = { headers: { "x-publishable-api-key": seeded.publishableKey }, ...ok };
        regionId = seeded.regionId;
        await seedBuilderCatalogue(container, seeded.salesChannelId);
        variant = await seedDoorProducts(container, seeded.salesChannelId);
        await setPackageBuilderSwitch(container, true, "security_builder");
      });

      const said = (res: Res) => `${res.status} ${JSON.stringify(res.data).slice(0, 400)}`;
      const svc = () => getContainer().resolve<BuilderAccountModuleService>(BUILDER_ACCOUNT_MODULE);
      const pg = () =>
        getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
      const audits = (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action });

      async function signUp(phone: string): Promise<Opts & { id: string }> {
        const password = ["door", "pkg", "609"].join("-");
        const { data } = await api.post("/auth/customer/phonepass/register", { phone, password });
        const as = (token: string) => ({
          headers: { ...guest.headers, authorization: `Bearer ${token}` },
          ...ok,
        });
        const made = await api.post(
          "/store/customers",
          { email: `${phone}@example.test` },
          as(data.token),
        );
        const login = await api.post("/auth/customer/phonepass", { identifier: phone, password });
        return { ...as(login.data.token), id: made.data.customer.id };
      }
      const save = async (who: Opts, request: object) => {
        // A CCTV package is sent as the pages do today: without a builder.
        const builder = request === cctv ? {} : { builder: "security" };
        const body = { ...builder, name: "My package", request };
        const res: Res = await api.post(PACKAGES, body, who);
        expect(said(res)).toMatch(/^201 /);
        return res.data.package as Json;
      };
      const quote = (who: Opts, id: string, extra: object = {}): Promise<Res> =>
        api.post(`${PACKAGES}/${id}/quote`, { locale: "en", ...extra }, who);
      const cartOf = async (who: Opts) =>
        (await api.post("/store/carts", { region_id: regionId }, who)).data.cart.id as string;
      const accept = (who: Opts, id: string, cart_id: string, extra: object = {}): Promise<Res> =>
        api.post(`${QUOTES}/${id}/accept`, { cart_id, ...extra }, who);

      /** Runs one side of the migration against the test database, as the migrator would. */
      async function migrate(side: "up" | "down") {
        const sql: string[] = [];
        const m = Object.create(Migration20261225030000.prototype) as Record<
          "up" | "down",
          () => Promise<void>
        > & { addSql: (q: string) => void };
        m.addSql = (q) => sql.push(q);
        await m[side]();
        await pg().raw(`begin; ${sql.join("\n")} commit;`);
      }

      it("the list has a CCTV and a security package, each priced by its own rules; one bad row does not break it", async () => {
        const me = await signUp("01711060901");
        const kit = await save(me, cctv);
        const doors = await save(me, door("metal"));
        expect(kit).toMatchObject({ builder: "cctv", current: { status: "ok", requested: null } });
        expect(kit).not.toHaveProperty("ask_escape_door");
        expect(doors).toMatchObject({
          builder: "security",
          ask_escape_door: true,
          request: { answers: { purpose: "access" }, picks: { terminal: {} } },
          current: { status: "ok", delta: 0, requested: null },
        });
        expect(doors.request.answers).not.toHaveProperty("escape_door");
        const [stored] = await svc().listSavedPackages({ id: doors.id });
        expect(stored!.request).toMatchObject({ answers: { escape_door: false } });

        // A row its rules cannot read: only that one has no price today.
        await pg().raw(`update saved_package set request = '{"answers":{}}' where id = ?`, [
          kit.id,
        ]);
        const list: Res = await api.get(PACKAGES, me);
        expect(list.status).toBe(200);
        const byId = Object.fromEntries(list.data.packages.map((p: Json) => [p.id, p]));
        expect(byId[kit.id]).toMatchObject({ current: null, saved: kit.saved });
        expect(byId[doors.id].current).toMatchObject({ status: "ok" });
      });

      it("each builder by its own switch: the other one's packages stay usable", async () => {
        const me = await signUp("01711060902");
        const kit = await save(me, cctv);
        const doors = await save(me, door("metal"));
        const q = (await quote(me, doors.id, { escape_door: false })).data.quotation;
        const cart = await cartOf(me);
        await setPackageBuilderSwitch(getContainer(), false, "security_builder");
        const list: Res = await api.get(PACKAGES, me);
        const current = Object.fromEntries(list.data.packages.map((p: Json) => [p.id, p.current]));
        expect(current[doors.id]).toBeNull();
        expect(current[kit.id]).toMatchObject({ status: "ok" });
        for (const res of [
          await api.get(`${PACKAGES}/${doors.id}`, me),
          await quote(me, doors.id, { escape_door: false }),
          await api.post(
            PACKAGES,
            { builder: "security", name: "Door", request: door("metal") },
            me,
          ),
          await api.post("/store/builder/security/share", { request: door("metal") }, guest),
          await api.post(
            "/store/builder/security/quote",
            { request: door("metal"), locale: "en" },
            guest,
          ),
          await accept(me, q.id, cart),
        ]) {
          expect(res.status).toBe(404);
        }
        expect((await api.get(`${QUOTES}/${q.id}`, me)).status).toBe(200);

        await setPackageBuilderSwitch(getContainer(), true, "security_builder");
        await setPackageBuilderSwitch(getContainer(), false);
        expect((await api.get(`${PACKAGES}/${doors.id}`, me)).status).toBe(200);
        expect((await api.get(`${PACKAGES}/${kit.id}`, me)).status).toBe(404);
        await setPackageBuilderSwitch(getContainer(), false, "security_builder");
        expect((await api.get(PACKAGES, me)).status).toBe(404);
      });

      it("a request belongs to its builder, the answer is required, and rows are the customer's own", async () => {
        const me = await signUp("01711060903");
        const other = await signUp("01711060904");
        const doors = await save(me, door("metal"));
        const unanswered = { ...door("metal").answers, escape_door: undefined };
        for (const [path, body] of [
          [PACKAGES, { builder: "security", name: "Door", request: cctv }],
          [PACKAGES, { builder: "cctv", name: "Door", request: door("metal") }],
          [PACKAGES, { builder: "alarm", name: "Door", request: door("metal") }],
          [PACKAGES, { builder: "security", name: "Door", request: { answers: unanswered } }],
          [`${PACKAGES}/${doors.id}`, { request: cctv }],
          [`${PACKAGES}/${doors.id}`, { builder: "cctv", request: cctv }],
          ["/store/builder/security/share", { request: { answers: unanswered } }],
          ["/store/builder/security/quote", { request: cctv, locale: "en" }],
        ] as [string, object][]) {
          expect([path, (await api.post(path, body, me)).status]).toEqual([path, 400]);
        }
        expect((await quote(other, doors.id, { escape_door: true })).status).toBe(404);
        expect((await quote(guest, doors.id, { escape_door: false })).status).toBe(401);
        const renamed = await api.post(`${PACKAGES}/${doors.id}`, { name: "Front door" }, me);
        expect(renamed.data.package).toMatchObject({ name: "Front door", builder: "security" });
      });

      it("a quotation asks the door question again, and is priced with and keeps the new answer", async () => {
        const me = await signUp("01711060905");
        // Saved with "yes": a draft that cannot be ordered.
        const doors = await save(me, door("metal", true));
        expect(doors).toMatchObject({ saved: { status: "incomplete" }, state: "draft" });
        const unasked = await quote(me, doors.id);
        expect(said(unasked)).toMatch(/^400 .*escape_door/);
        const no = await quote(me, doors.id, { escape_door: false });
        expect(said(no)).toMatch(/^201 /);
        expect(no.data.quotation).toMatchObject({ builder: "security", requested: null });
        const [row] = await svc().listQuotations({ id: no.data.quotation.id });
        expect(row).toMatchObject({
          builder: "security",
          request: { answers: { purpose: "access", escape_door: false } },
        });
        const pdf = await api.get(`${QUOTES}/${row!.id}/pdf`, me);
        expect(pdf.headers["content-type"]).toBe("application/pdf");
        // The same package again: the same quotation.
        const again = await quote(me, doors.id, { escape_door: false });
        expect([again.status, again.data.quotation.id]).toEqual([200, row!.id]);
      });

      it('"yes" on a saved package: no quotation, and its open ones are cancelled and logged', async () => {
        const me = await signUp("01711060906");
        const doors = await save(me, door("metal"));
        const untouched = await save(me, door("metal"));
        const first = (await quote(me, doors.id, { escape_door: false })).data.quotation;
        const other = (await quote(me, untouched.id, { escape_door: false })).data.quotation;

        const yes = await quote(me, doors.id, { escape_door: true });
        expect(yes.status).toBe(409);
        expect(yes.data).toMatchObject({ code: "package_not_ready", status: "incomplete" });
        expect(yes.data.checks.map((c: { id: string }) => c.id)).toContain("escape_door");
        const statusOf = async (id: string) =>
          (await api.get(`${QUOTES}/${id}`, me)).data.quotation.status as string;
        expect(await statusOf(first.id)).toBe("cancelled");
        expect(await statusOf(other.id)).toBe("quoted");
        const refused = await accept(me, first.id, await cartOf(me));
        expect([refused.status, refused.data.code]).toEqual([409, "quotation_cancelled"]);
        const entries = await audits("quotation.cancel");
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          entity_id: first.id,
          actor_role: "customer",
          ip: null,
          before: { status: "quoted", number: first.number },
          after: { status: "cancelled", reason: "escape_door" },
        });
        expect(await svc().listQuotations({ saved_package_id: doors.id })).toHaveLength(1);

        // The same when the edited package is saved over it.
        const edited = await api.post(
          `${PACKAGES}/${untouched.id}`,
          { builder: "security", request: door("metal", true) },
          me,
        );
        expect(edited.data.package).toMatchObject({ state: "draft", quotation: null });
        expect(await statusOf(other.id)).toBe("cancelled");
      });

      it('"yes" from another tab, or the package deleted, while the PDF is made: nothing is stored', async () => {
        const me = await signUp("01711060914");
        const files = getContainer().resolve(Modules.FILE);
        const removed = jest.spyOn(files, "deleteFiles");
        const doors = await save(me, door("metal"));
        duringPdf.run = async () =>
          expect((await quote(me, doors.id, { escape_door: true })).status).toBe(409);
        const late = await quote(me, doors.id, { escape_door: false });
        expect(said(late)).toMatch(/^409 .*package_not_ready/);
        expect(late.data.message).toContain("Have an engineer look at the door before you order");
        // Neither the customer nor staff get a quotation to open, and its PDF is gone.
        expect(await svc().listQuotations({}, { withDeleted: true })).toEqual([]);
        expect(await audits("quotation.create")).toHaveLength(0);
        expect(removed).toHaveBeenCalledTimes(1);
        // The package keeps the newest answer; a new "no" is a new quotation.
        const seen: Res = await api.get(`${PACKAGES}/${doors.id}`, me);
        expect(seen.data.package.current.status).toBe("incomplete");
        expect((await quote(me, doors.id, { escape_door: false })).status).toBe(201);

        const gone = await save(me, door("metal"));
        duringPdf.run = async () =>
          expect((await api.delete(`${PACKAGES}/${gone.id}`, me)).status).toBe(200);
        const deleted = await quote(me, gone.id, { escape_door: false });
        expect([deleted.status, deleted.data.code]).toEqual([409, "package_deleted"]);
        expect(deleted.data.message).toContain("no quotation was made");
        expect(await svc().listQuotations({ saved_package_id: gone.id })).toEqual([]);
        expect(removed).toHaveBeenCalledTimes(2);
        removed.mockRestore();
      });

      it('"yes" while an accept is under way that then fails: the quotation is cancelled, not open again', async () => {
        const me = await signUp("01711060917");
        const cart = await cartOf(me);
        const doors = await save(me, door("metal"));
        const { quotation } = (await quote(me, doors.id, { escape_door: false })).data;
        const row = async () => (await svc().listQuotations({ id: quotation.id }))[0]!;

        // Without a "yes" the quotation is open again.
        failAdd.run = async () => expect((await row()).status).toBe("accepted");
        expect((await accept(me, quotation.id, cart)).status).toBe(500);
        expect(await row()).toMatchObject({ status: "quoted", accepted_at: null, cart_id: null });
        expect(await audits("quotation.cancel")).toHaveLength(0);

        failAdd.run = async () => {
          expect((await quote(me, doors.id, { escape_door: true })).status).toBe(409);
          expect((await row()).status).toBe("accepted");
        };
        expect((await accept(me, quotation.id, cart)).status).toBe(500);
        expect(await row()).toMatchObject({
          status: "cancelled",
          accepted_at: null,
          cart_id: null,
        });
        const cancels = await audits("quotation.cancel");
        expect(cancels).toHaveLength(1);
        expect(cancels[0]).toMatchObject({
          entity_id: quotation.id,
          after: { status: "cancelled", reason: "escape_door" },
        });
        const again = await accept(me, quotation.id, cart);
        expect([again.status, again.data.code]).toEqual([409, "quotation_cancelled"]);
        expect(await audits("quotation.accept")).toHaveLength(0);
      });

      it("a package edited while its quotation is made: nothing is stored, whatever it holds now", async () => {
        const me = await signUp("01711060918");
        const edit = (id: string, request: object) =>
          api.post(`${PACKAGES}/${id}`, { builder: "security", request }, me);
        const doors = await save(me, door("metal"));
        // "Yes", then the doors are taken out: the attendance package has no answer to look at.
        duringPdf.run = async () => {
          expect((await quote(me, doors.id, { escape_door: true })).status).toBe(409);
          expect((await edit(doors.id, attendance)).status).toBe(200);
        };
        const late = await quote(me, doors.id, { escape_door: false });
        expect([late.status, late.data.code]).toEqual([409, "package_changed"]);
        expect(await svc().listQuotations({}, { withDeleted: true })).toEqual([]);

        // Another door, still "no": the quotation of the old doors is not stored either.
        const two = await save(me, door("metal"));
        duringPdf.run = async () => {
          expect((await edit(two.id, door("glass"))).status).toBe(200);
        };
        const other = await quote(me, two.id, { escape_door: false });
        expect([other.status, other.data.code]).toEqual([409, "package_changed"]);
        expect(await svc().listQuotations({}, { withDeleted: true })).toEqual([]);
      });

      it("a quotation with doors is accepted only while its package is there and says no", async () => {
        const me = await signUp("01711060919");
        const cart = await cartOf(me);
        const quoted = async (request: object, extra: object = {}) => {
          const pkg = await save(me, request);
          return { pkg, q: (await quote(me, pkg.id, extra)).data.quotation };
        };
        const row = async (id: string) => (await svc().listQuotations({ id }))[0]!;
        const items = async () =>
          (await api.get(`/store/carts/${cart}`, me)).data.cart.items as unknown[];
        const outdated = async (id: string) => {
          const res = await accept(me, id, cart);
          expect([res.status, res.data.code]).toEqual([409, "quotation_outdated"]);
          expect((await row(id)).status).toBe("quoted");
          expect(await items()).toHaveLength(0);
        };

        const deleted = await quoted(door("metal"), { escape_door: false });
        await api.delete(`${PACKAGES}/${deleted.pkg.id}`, me);
        await outdated(deleted.q.id);
        const edited = await quoted(door("metal"), { escape_door: false });
        const body = { builder: "security", request: attendance };
        expect((await api.post(`${PACKAGES}/${edited.pkg.id}`, body, me)).status).toBe(200);
        await outdated(edited.q.id);

        // Deleted while an accept is under way that then fails: like a "yes".
        const late = await quoted(door("metal"), { escape_door: false });
        failAdd.run = async () =>
          expect((await api.delete(`${PACKAGES}/${late.pkg.id}`, me)).status).toBe(200);
        expect((await accept(me, late.q.id, cart)).status).toBe(500);
        expect(await row(late.q.id)).toMatchObject({ status: "cancelled", cart_id: null });
        const cancels = await audits("quotation.cancel");
        expect(cancels.map((c) => c.after)).toEqual([
          { status: "cancelled", reason: "package_deleted" },
        ]);

        // Without doors, as before: the quotation outlives its package.
        for (const request of [attendance, cctv]) {
          const { pkg, q } = await quoted(request);
          await api.delete(`${PACKAGES}/${pkg.id}`, me);
          const res: Res = await accept(me, q.id, cart);
          expect(said(res)).toMatch(/^200 /);
        }
      });

      it("no promotion lowers an accepted quotation with doors (issue 2054); added directly, it may", async () => {
        const me = await signUp("01711060922");
        const cart = await cartOf(me);
        const doors = await save(me, door("metal"));
        const { quotation } = (await quote(me, doors.id, { escape_door: false })).data;
        const source = { kind: "security", request: door("metal") };
        expect((await api.post(`/store/carts/${cart}/packages`, { source }, me)).status).toBe(200);
        const discountable = async () =>
          (await getContainer().resolve(Modules.CART).listLineItems({ cart_id: cart })).map(
            (l) => l.is_discountable,
          );
        const direct = await discountable();
        expect(new Set(direct)).toEqual(new Set([true]));
        expect(said(await accept(me, quotation.id, cart))).toMatch(/^200 /);
        const all = await discountable();
        expect(all).toHaveLength(2 * direct.length);
        expect(all.filter((d) => d === false)).toHaveLength(direct.length);
      });

      it('"yes" after a quotation was accepted: the answer says to take the package out of the cart', async () => {
        const me = await signUp("01711060920");
        const doors = await save(me, door("metal"));
        const { quotation } = (await quote(me, doors.id, { escape_door: false })).data;
        const cart = await cartOf(me);
        const before = await quote(me, doors.id, { escape_door: true });
        expect(before.data).not.toHaveProperty("in_cart");
        expect((await accept(me, quotation.id, cart)).data.code).toBe("quotation_cancelled");

        const again = (await quote(me, doors.id, { escape_door: false })).data.quotation;
        expect((await accept(me, again.id, cart)).status).toBe(200);
        const yes = await quote(me, doors.id, { escape_door: true });
        expect(yes.data).toMatchObject({ code: "package_not_ready", in_cart: true });
        expect(yes.data.message).toContain("remove the package from your cart");
        // Ordered: there is nothing to take out any more.
        await getContainer()
          .resolve(Modules.CART)
          .updateCarts(cart, { completed_at: new Date() } as never);
        const ordered = await quote(me, doors.id, { escape_door: true });
        expect(ordered.data).not.toHaveProperty("in_cart");
      });

      it("an edited package gets a new quotation, also when parts and total are the same", async () => {
        const me = await signUp("01711060921");
        const pkg = await save(me, attendance);
        const first = await quote(me, pkg.id);
        expect([first.status, (await quote(me, pkg.id)).status]).toEqual([201, 200]);
        const request = { answers: { ...attendance.answers, place: "shop" } };
        const edited = await api.post(
          `${PACKAGES}/${pkg.id}`,
          { builder: "security", request },
          me,
        );
        expect(edited.status).toBe(200);
        const next = await quote(me, pkg.id);
        expect(next.status).toBe(201);
        expect(next.data.quotation.id).not.toBe(first.data.quotation.id);
        expect(next.data.quotation.total).toBe(first.data.quotation.total);
        const stored = await svc().listQuotations({ id: next.data.quotation.id });
        expect(stored[0]!.request).toMatchObject({ answers: { place: "shop" } });
      });

      it("the same package quoted twice at once gives one quotation", async () => {
        const me = await signUp("01711060915");
        const doors = await save(me, door("metal"));
        const first: { answer?: Res } = {};
        // The second request runs from start to end while the first one's PDF is being made.
        duringPdf.run = async () => {
          first.answer = await quote(me, doors.id, { escape_door: false });
        };
        const second = await quote(me, doors.id, { escape_door: false });
        expect([first.answer!.status, second.status]).toEqual([201, 200]);
        expect(second.data.quotation.id).toBe(first.answer!.data.quotation.id);
        expect(await svc().listQuotations({})).toHaveLength(1);
        expect(await audits("quotation.create")).toHaveLength(1);
        // And truly side by side.
        const other = await save(me, door("metal"));
        const both = await Promise.all(
          [1, 2].map(() => quote(me, other.id, { escape_door: false })),
        );
        expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
        expect(await svc().listQuotations({ saved_package_id: other.id })).toHaveLength(1);
      });

      it("a request that stops while it stores leaves nothing behind", async () => {
        const me = await signUp("01711060916");
        const doors = await save(me, door("metal"));
        failAudit.action = "quotation.create";
        expect((await quote(me, doors.id, { escape_door: false })).status).toBe(500);
        expect(await svc().listQuotations({}, { withDeleted: true })).toEqual([]);
        // The next request is not disturbed; a "yes" that stops leaves the quotation as it was.
        expect((await quote(me, doors.id, { escape_door: false })).status).toBe(201);
        failAudit.action = "quotation.cancel";
        expect((await quote(me, doors.id, { escape_door: true })).status).toBe(500);
        const [open] = await svc().listQuotations({ saved_package_id: doors.id });
        expect(open!.status).toBe("quoted");
        const seen: Res = await api.get(`${PACKAGES}/${doors.id}`, me);
        expect(seen.data.package.current.status).toBe("ok");
      });

      it("an attendance package has no door question and is quoted without it", async () => {
        const me = await signUp("01711060907");
        const pkg = await save(me, attendance);
        expect(pkg).not.toHaveProperty("ask_escape_door");
        const res = await quote(me, pkg.id);
        expect(said(res)).toMatch(/^201 /);
        expect(res.data.quotation).toMatchObject({ builder: "security", requested: null });
        const accepted = await accept(me, res.data.quotation.id, await cartOf(me));
        expect(said(accepted)).toMatch(/^200 /);
      });

      it("a new package needs the margin of its price; a quotation keeps the limit on the cost (issue 2167)", async () => {
        const me = await signUp("01711060917");
        const pkg = await save(me, attendance);
        const q = (await quote(me, pkg.id)).data.quotation;
        const line = q.lines[0] as { variant_id: string; unit_price: number };
        const container = getContainer();
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        await settings.createShopSettings({ key: "pricing", value: { min_margin_pct: 10 } });
        const costs = container.resolve<PricingExtrasModuleService>(PRICING_EXTRAS_MODULE);
        const [cost] = await costs.createVariantCosts([
          { variant_id: line.variant_id, cost_amount: line.unit_price / 1.05, source: "manual" },
        ]);
        const sell = async () =>
          api.post(
            `/store/carts/${await cartOf(me)}/packages`,
            { source: { kind: "security", request: attendance } },
            me,
          );
        resetBuilderCache();
        expect((await accept(me, q.id, await cartOf(me))).data.code).toBe("package_not_ready");
        // 10.5% on the cost is 9.5% of the price
        await costs.updateVariantCosts({ id: cost!.id, cost_amount: line.unit_price / 1.105 });
        resetBuilderCache();
        expect((await sell()).status).toBe(409);
        expect(said(await accept(me, q.id, await cartOf(me)))).toMatch(/^200 /);
      });

      it("a lock out of stock: in the quotation without a price; accept needs a contact and stores the request", async () => {
        const me = await signUp("01711060908");
        const pkg = await save(me, door("wooden"));
        const asked = [
          expect.objectContaining({
            variant_id: variant.lock,
            quantity: 1,
            title: "Magnetic Lock 600",
          }),
        ];
        expect(pkg.current.requested).toEqual(asked);
        const q = (await quote(me, pkg.id, { escape_door: false })).data.quotation;
        expect(q.requested).toEqual(asked);
        expect(Object.keys(q.requested[0]).sort()).toEqual([
          "product_id",
          "quantity",
          "title",
          "variant_id",
        ]);
        expect(JSON.stringify(q.lines)).not.toContain(variant.lock);

        const cart = await cartOf(me);
        const demand = getContainer().resolve<DemandModuleService>(DEMAND_MODULE);
        const without = await accept(me, q.id, cart);
        expect([without.status, without.data.code]).toEqual([409, "contact_needed"]);
        expect(await demand.listProductRequests({})).toHaveLength(0);
        expect((await api.get(`${QUOTES}/${q.id}`, me)).data.quotation.status).toBe("quoted");

        const done = await accept(me, q.id, cart, { contact });
        expect(said(done)).toMatch(/^200 /);
        const items = (await api.get(`/store/carts/${cart}`, me)).data.cart.items as {
          variant_id: string;
        }[];
        expect(items.map((i) => i.variant_id)).not.toContain(variant.lock);
        const [request] = await demand.listProductRequests({});
        expect(request).toMatchObject({ variant_id: variant.lock, customer_id: me.id });

        // A contact counts against the product request form's limit per mobile, here too.
        const codes: number[] = [];
        for (let i = 0; i < 5; i++) {
          codes.push((await accept(me, q.id, cart, { contact })).status);
        }
        expect(codes).toEqual([409, 409, 409, 409, 429]);

        const copy = await exportPersonalData(getContainer(), me.id);
        expect((copy as { quotations: unknown[] }).quotations).toEqual([
          expect.objectContaining({ builder: "security", requested: asked }),
        ]);
      });

      it("a lock that sold out after the quote: a new quotation, and accept asks to confirm", async () => {
        const me = await signUp("01711060909");
        const pkg = await save(me, door("metal"));
        const q = (await quote(me, pkg.id, { escape_door: false })).data.quotation;
        await updateProductVariantsWorkflow(getContainer()).run({
          input: { selector: { id: variant.gate }, update: { manage_inventory: true } },
        });
        resetBuilderCache();
        const next = await quote(me, pkg.id, { escape_door: false });
        expect(next.status).toBe(201);
        expect(next.data.quotation.requested).toHaveLength(1);
        const res = await accept(me, q.id, await cartOf(me), { contact });
        expect(res.data).toMatchObject({
          code: "price_changed",
          requested: [{ variant_id: variant.gate }],
        });
      });

      it("a shared security package: its own code, no names, and the door question left out", async () => {
        const post = (request: object): Promise<Res> =>
          api.post("/store/builder/security/share", { request }, guest);
        const made = await post(door("metal"));
        expect(said(made)).toMatch(/^201 /);
        const code = made.data.code as string;
        expect((await post(door("metal"))).data.code).toBe(code);
        expect((await post(door("metal", true))).status).toBe(409);

        const { data }: Res = await api.get(`${SHARE}/${code}`, guest);
        expect(data.share).toMatchObject({
          builder: "security",
          ask_escape_door: true,
          label: { en: "Door access package · Office · 1 door" },
          current: { status: "ok", requested: null },
          price_changes: [],
          stock_flags: [],
        });
        expect(JSON.stringify(data)).not.toMatch(/"escape_door"|customer|"phone":/);
        // The CCTV route answers CCTV links only; the new one opens both.
        expect((await api.get(`/store/builder/cctv/share/${code}`, guest)).status).toBe(404);
        const kit: Res = await api.post("/store/builder/cctv/share", { request: cctv }, guest);
        const both: Res = await api.get(`${SHARE}/${kit.data.code}`, guest);
        expect(both.data.share).toMatchObject({ builder: "cctv", current: { status: "ok" } });
        expect(both.data.share).not.toHaveProperty("ask_escape_door");

        // Rules that fail on it: what was shared is still shown.
        await pg().raw(`update shared_package set request = '{"answers":{}}' where code = ?`, [
          kit.data.code,
        ]);
        const broken: Res = await api.get(`${SHARE}/${kit.data.code}`, guest);
        expect(broken.data.share).toMatchObject({ current: null, shared: both.data.share.shared });

        await setPackageBuilderSwitch(getContainer(), false, "security_builder");
        expect((await api.get(`${SHARE}/${code}`, guest)).status).toBe(404);
        expect((await api.get(`${SHARE}/${"x".repeat(22)}`, guest)).status).toBe(404);
      });

      it("a quotation's own link, withdrawn and made anew, is still a security link (issue 1786)", async () => {
        const me = await signUp("01711060923");
        const pkg = await save(me, door("metal"));
        const made = await quote(me, pkg.id, { escape_door: false });
        const { id, number } = made.data.quotation as { id: string; number: string };
        const linkOf = async () =>
          (
            await pg().raw(
              `select s.code, s.builder, s.fingerprint, s.request, s.lines_at_share
                 from quotation q join shared_package s on s.code = q.share_code
                where q.id = ? and s.deleted_at is null`,
              [id],
            )
          ).rows[0];
        const open = async (code: string): Promise<Res> => api.get(`${SHARE}/${code}`, guest);
        const old = await linkOf();
        expect(old).toMatchObject({ builder: "security", fingerprint: `quotation:${number}` });

        await withdrawQuotationLink(getContainer(), id, customerActor());
        expect((await open(old.code)).status).toBe(404);
        await newQuotationLink(getContainer(), id, customerActor());
        const { code, ...again } = await linkOf();
        const { code: was, ...before } = old;
        expect(code).not.toBe(was);
        // The same answers, parts, prices and builder as the first one.
        expect(again).toEqual(before);
        const page = await open(code);
        expect(page.data.share).toMatchObject({
          builder: "security",
          ask_escape_door: true,
          current: { status: "ok" },
          price_changes: [],
        });
        expect(JSON.stringify(page.data)).not.toContain('"escape_door"');

        // The PDF still has the withdrawn link: asking again makes a new quotation, then keeps it.
        const next = await quote(me, pkg.id, { escape_door: false });
        expect([next.status, next.data.quotation.id === id]).toEqual([201, false]);
        const kept = await quote(me, pkg.id, { escape_door: false });
        expect([kept.status, kept.data.quotation.id]).toEqual([200, next.data.quotation.id]);

        // The end that staff can set counts for this builder's links too, on every route.
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const ends = await settings.createShopSettings({
          key: "quotations",
          value: { link_days: 30 },
        });
        expect((await open(code)).status).toBe(200);
        const past = "now() - interval '40 days'";
        await pg().raw(`update quotation set expires_at = ${past} where id = ?`, [id]);
        await pg().raw(`update shared_package set created_at = ${past} where code = ?`, [code]);
        expect((await open(code)).status).toBe(404);
        await settings.deleteShopSettings(ends.id);
        expect((await open(code)).status).toBe(200);

        await setPackageBuilderSwitch(getContainer(), false, "security_builder");
        expect((await open(code)).status).toBe(404);
      });

      it("the PDF quote of a security package, and none for a door that people escape by", async () => {
        const path = "/store/builder/security/quote";
        const pdf = await api.post(
          path,
          { request: door("wooden"), locale: "bn" },
          { ...guest, responseType: "arraybuffer" },
        );
        expect([pdf.status, pdf.headers["content-type"]]).toEqual([200, "application/pdf"]);
        const yes = await api.post(path, { request: door("metal", true), locale: "en" }, guest);
        expect([yes.status, yes.data.code]).toEqual([409, "package_not_ready"]);
      });

      it("a row of a builder this release does not know: listed without a price, refused clearly", async () => {
        const me = await signUp("01711060910");
        const pkg = await save(me, door("metal"));
        const q = (await quote(me, pkg.id, { escape_door: false })).data.quotation;
        await pg().raw(`alter table quotation drop constraint quotation_builder_check`);
        await pg().raw(`alter table saved_package drop constraint saved_package_builder_check`);
        try {
          await pg().raw(`update quotation set builder = 'alarm'`);
          await pg().raw(`update saved_package set builder = 'alarm'`);
          const list: Res = await api.get(PACKAGES, me);
          expect(list.data.packages).toEqual([
            expect.objectContaining({ builder: "alarm", current: null }),
          ]);
          expect((await api.get(QUOTES, me)).data.quotations).toHaveLength(1);
          for (const res of [
            await api.get(`${PACKAGES}/${pkg.id}`, me),
            await quote(me, pkg.id, { escape_door: false }),
            await api.get(`${QUOTES}/${q.id}`, me),
            await accept(me, q.id, await cartOf(me)),
          ] as Res[]) {
            expect(said(res)).toMatch(/^400 .*a builder this shop does not have now/);
          }
        } finally {
          await pg().raw(`update quotation set builder = 'security'`);
          await pg().raw(`update saved_package set builder = 'security'`);
          for (const table of ["quotation", "saved_package"]) {
            await pg().raw(
              `alter table ${table} add constraint ${table}_builder_check check (builder in ('cctv', 'security'))`,
            );
          }
        }
      });

      it("the database: a quotation of the release before reads as CCTV; `requested` is 1 to 10 items", async () => {
        const me = await signUp("01711060911");
        const pkg = await save(me, cctv);
        const q = (await quote(me, pkg.id)).data.quotation;
        // As the release before saves it: a request and no builder.
        await pg().raw(`update quotation set builder = null where id = ?`, [q.id]);
        const seen: Res = await api.get(`${QUOTES}/${q.id}`, me);
        expect(seen.data.quotation).toMatchObject({ builder: "cctv", requested: null });
        expect(said(await accept(me, q.id, await cartOf(me)))).toMatch(/^200 /);

        const set = (column: string, value: string) =>
          pg().raw(`update quotation set ${column} = ${value} where id = '${q.id}'`);
        const item = `{"variant_id":"v"}`;
        const items = (n: number) => `'[${Array(n).fill(item).join(",")}]'::jsonb`;
        for (const bad of [`'{}'::jsonb`, `'[]'::jsonb`, items(11)]) {
          await expect(set("requested", bad)).rejects.toThrow(/quotation_requested_check/);
        }
        await set("requested", items(10));
        await set("requested", "null");
        await set("request", "null");
        await expect(set("builder", "'cctv'")).rejects.toThrow(/quotation_builder_request_check/);
      });

      it("up, down, up: a security quotation is still security; cleanup and erase work after a down", async () => {
        const me = await signUp("01711060912");
        const other = await signUp("01711060913");
        await quote(me, (await save(me, cctv)).id);
        await quote(me, (await save(me, door("metal"))).id, { escape_door: false });
        await quote(other, (await save(other, door("metal"))).id, { escape_door: false });
        const rows = async (sql: string) => (await pg().raw(sql)).rows;
        const live = (table: string) =>
          rows(`select id from ${table} where deleted_at is null order by id`);

        // A link that staff withdrew (issue 1786): hidden, and its fingerprint says so.
        const withdrawn = await api.post(
          "/store/builder/security/share",
          { request: attendance },
          guest,
        );
        expect(said(withdrawn)).toMatch(/^201 /);
        await pg().raw(
          `update shared_package set deleted_at = now(), fingerprint = 'withdrawn:' || id where code = ?`,
          [withdrawn.data.code],
        );
        const linkOf = async (who: { id: string }) =>
          (
            await rows(
              `select share_code from quotation where builder = 'security' and customer_id = '${who.id}'`,
            )
          )[0].share_code as string;
        const kept = await linkOf(me);
        const erased = await linkOf(other);
        await migrate("down");
        try {
          expect(await live("saved_package")).toHaveLength(1);
          expect(await live("shared_package")).toHaveLength(1);
          expect(await live("quotation")).toHaveLength(1);
          const at = "now() - interval '3 years'";
          await pg().raw(`update shared_package set created_at = ${at} where deleted_at is null`);
          await pruneSharedPackages(getContainer());
          await erasePersonalData(getContainer(), other.id, { actor: customerActor() });
          expect(await rows(`select 1 from quotation where customer_id = '${other.id}'`)).toEqual(
            [],
          );
          expect(
            await rows(`select 1 from saved_package where customer_id = '${other.id}'`),
          ).toEqual([]);
        } finally {
          await migrate("up");
        }
        expect(
          await rows(
            `select builder, deleted_at is not null as hidden from quotation order by builder`,
          ),
        ).toEqual([
          { builder: "cctv", hidden: false },
          { builder: "security", hidden: true },
        ]);

        // The runbook's own SQL: everything the down hid is back, but not a withdrawn link, nor the
        // link of a quotation that was erased in between.
        const link = async (code: string) => (await api.get(`${SHARE}/${code}`, guest)).status;
        expect(await link(kept)).toBe(404);
        const runbook = readFileSync(
          join(__dirname, "../../../../docs/runbooks/security-builder.md"),
          "utf8",
        );
        const sql = /## Bringing the hidden rows back[^]*?```sql\n([^]*?)```/.exec(runbook)![1]!;
        await pg().raw(sql);
        expect(await live("quotation")).toHaveLength(2);
        expect(await live("saved_package")).toHaveLength(2);
        expect([await link(kept), await link(withdrawn.data.code), await link(erased)]).toEqual([
          200, 404, 404,
        ]);
      });
    });
  },
});
