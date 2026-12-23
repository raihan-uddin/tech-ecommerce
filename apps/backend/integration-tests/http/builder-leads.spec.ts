import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { asValue } from "@medusajs/framework/awilix";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { eraseOldBuilderLeads } from "../../src/jobs/erase-old-contact-tickets";
import { dhakaToday } from "../../src/lib/builder-lead";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { seedBuilderCatalogue } from "../helpers/builder";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Package Builder leads (issue 610): POST /store/builder/leads and the Demand board's
// /admin/demand/leads, with the builder on (as in builder-quote.spec.ts).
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
const NUMBER = /^R-\d{4}-\d{5}$/;
const request = { answers: { place: "home", cameras: { indoor: 2, outdoor: 0 } } };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("builder leads (issue 610)", () => {
      let store: Record<string, string>;
      let brevo: ReturnType<typeof mockBrevo>;
      let realSettings: unknown;

      const send = (body: object) =>
        api.post("/store/builder/leads", body, { headers: store, ...ok });
      const valid = {
        kind: "site_survey",
        name: "Rahim Uddin",
        phone: "01712-345678",
        area: "Mirpur 10, Dhaka",
        note: "Two-storey house",
        locale: "bn",
      };
      const demand = () => getContainer().resolve<DemandModuleService>(DEMAND_MODULE);

      beforeEach(async () => {
        resetRateLimits();
        brevo = mockBrevo();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        await seedBuilderCatalogue(container);
        await seedRoles(container);
        realSettings ??= container.resolve("shop_settings");
        const real = realSettings as Record<string | symbol, unknown> & {
          getSetting(key: string): Promise<unknown>;
        };
        // The order-alert recipients; every other setting and method as the real service.
        container.register(
          "shop_settings",
          asValue(
            new Proxy(real, {
              get: (target, prop) => {
                if (prop === "getSetting") {
                  return async (key: string) =>
                    key === "order_alerts"
                      ? { emails: ["staff@example.test"] }
                      : target.getSetting(key);
                }
                const value = target[prop];
                return typeof value === "function" ? value.bind(target) : value;
              },
            }),
          ),
        );
      });

      afterEach(() => {
        jest.restoreAllMocks();
        getContainer().register("shop_settings", asValue(realSettings));
      });

      it("stores the lead with the package priced by the server, emails staff, answers the number", async () => {
        await configureEmail(getContainer());
        const screen = await api.post("/store/builder/cctv/evaluate", request, {
          headers: store,
          ...ok,
        });
        expect(screen.data.status).toBe("ok");
        const res = await send({
          ...valid,
          preferred_date: dhakaToday(),
          request,
        });
        expect(res.status).toBe(201);
        expect(Object.keys(res.data).sort()).toEqual(["lead_number", "ok"]);
        expect(res.data.lead_number).toMatch(NUMBER);

        const [row] = await demand().listBuilderLeads({ lead_number: res.data.lead_number });
        expect(row).toMatchObject({
          kind: "site_survey",
          name: "Rahim Uddin",
          phone: "01712345678",
          area: "Mirpur 10, Dhaka",
          preferred_date: dhakaToday(),
          status: "open",
          locale: "bn",
        });
        const pkg = row!.package as {
          status: string;
          lines: Record<string, unknown>[];
          totals: { total: number };
          request: { answers: unknown };
        };
        expect(pkg.status).toBe("ok");
        expect(pkg.totals.total).toBe(screen.data.totals.total);
        expect(pkg.request.answers).toEqual(request.answers);
        expect(pkg.lines.length).toBe(screen.data.lines.length);
        // Never a cost price in what is stored.
        expect(JSON.stringify(pkg)).not.toMatch(/cost/i);

        expect(brevo.sent).toHaveLength(1);
        expect(brevo.sent[0]!.subject).toBe(`Site survey ${res.data.lead_number} from Rahim Uddin`);
        expect(brevo.sent[0]!.text).toContain("Mobile: 01712345678");
        expect(brevo.sent[0]!.text).toContain("Area: Mirpur 10, Dhaka");
      });

      it("takes a request without a package (the hub) and still answers when no email is set up", async () => {
        const res = await send({ ...valid, kind: "engineer" });
        expect(res.status).toBe(201);
        expect(res.data.lead_number).toMatch(NUMBER);
        expect(brevo.sent).toHaveLength(0);
        const [row] = await demand().listBuilderLeads({ lead_number: res.data.lead_number });
        expect(row).toMatchObject({ kind: "engineer", package: null, preferred_date: null });
      });

      it("keeps the lead when Brevo refuses", async () => {
        await configureEmail(getContainer());
        brevo.down = true;
        const res = await send(valid);
        expect(res.status).toBe(201);
        expect(await demand().listBuilderLeads({})).toHaveLength(1);
      });

      it("validation: 400 for a bad mobile, a missing area, a past date, an unknown key or kind", async () => {
        for (const body of [
          { ...valid, phone: "01212345678" },
          { ...valid, phone: "0171234567" },
          { ...valid, area: undefined },
          { ...valid, name: "" },
          { ...valid, preferred_date: "2020-01-01" },
          { ...valid, preferred_date: "2027-02-30" },
          { ...valid, kind: "callback" },
          { ...valid, total: 100 },
          { ...valid, request: { ...request, lines: [] } },
        ]) {
          const res = await send(body);
          expect(res.status).toBe(400);
        }
        expect(await demand().listBuilderLeads({})).toHaveLength(0);
      });

      it("a filled honeypot gets the normal answer and stores nothing", async () => {
        await configureEmail(getContainer());
        const res = await send({ ...valid, website: "https://spam.example" });
        expect(res.status).toBe(201);
        expect(res.data).toEqual({ ok: true });
        expect(await demand().listBuilderLeads({})).toHaveLength(0);
        expect(brevo.sent).toHaveLength(0);
      });

      it("rate limit: 3 requests per mobile per hour, then 429", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 4; i++) statuses.push((await send(valid)).status);
        expect(statuses).toEqual([201, 201, 201, 429]);
      });

      it("rate limit: 5 requests per mobile per day, on top of 3 per hour (issue 1585)", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 3; i++) statuses.push((await send(valid)).status);
        // Over an hour later the hourly window is new; the day's is not.
        const real = Date.now;
        jest.spyOn(Date, "now").mockImplementation(() => real() + 3601 * 1000);
        for (let i = 0; i < 3; i++) statuses.push((await send(valid)).status);
        expect(statuses).toEqual([201, 201, 201, 201, 201, 429]);
        // Another mobile is not affected.
        expect((await send({ ...valid, phone: "01812345678" })).status).toBe(201);
        expect(await demand().listBuilderLeads({})).toHaveLength(6);
      });

      it("erases leads closed more than 24 months ago (retention, issue 1585)", async () => {
        const container = getContainer();
        const numbers: string[] = [];
        for (const phone of ["01611111114", "01611111115", "01611111116"]) {
          numbers.push((await send({ ...valid, phone, request })).data.lead_number);
        }
        const byNumber = async (n: string) =>
          (await demand().listBuilderLeads({ lead_number: n }, { take: 1 }))[0]!;
        const [old, open, recent] = await Promise.all(numbers.map(byNumber));
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const longAgo = new Date(Date.now() - 25 * 31 * 86_400_000).toISOString();
        await pg.raw(
          `update builder_lead set status = 'closed', staff_note = 'Called', updated_at = ? where id = ?`,
          [longAgo, old!.id],
        );
        // Old but still open, and closed a short time ago: both kept.
        await pg.raw(`update builder_lead set updated_at = ? where id = ?`, [longAgo, open!.id]);
        await pg.raw(`update builder_lead set status = 'closed' where id = ?`, [recent!.id]);

        expect(await eraseOldBuilderLeads(container)).toBe(1);
        const erased = await byNumber(numbers[0]!);
        expect(erased).toMatchObject({
          lead_number: numbers[0],
          kind: "site_survey",
          status: "closed",
          name: "Erased",
          phone: "",
          area: "",
          note: null,
          staff_note: null,
        });
        expect((erased.package as { status: string }).status).toBe("ok");
        expect(await byNumber(numbers[1]!)).toMatchObject({ name: "Rahim Uddin", status: "open" });
        expect(await byNumber(numbers[2]!)).toMatchObject({
          phone: "01611111116",
          status: "closed",
        });
        // Safe to repeat.
        expect(await eraseOldBuilderLeads(container)).toBe(0);
      });

      it("rate limit: 10 valid requests per IP per hour, then 429", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 11; i++) {
          statuses.push(
            (await send({ ...valid, phone: `0171111${String(i).padStart(4, "0")}` })).status,
          );
        }
        expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
        expect(statuses[10]).toBe(429);
      });

      it("a per-IP cap applies before validation, so junk bodies are counted too", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 31; i++) statuses.push((await send({ junk: i })).status);
        expect(statuses.slice(0, 30).every((s) => s === 400)).toBe(true);
        expect(statuses[30]).toBe(429);
      });

      it("admin: demand.view lists, customers.view shows contacts, demand.edit changes status (audited)", async () => {
        const created = await send({ ...valid, request });
        const number = created.data.lead_number as string;
        await send({ ...valid, kind: "engineer", phone: "01812345678" });

        // Without demand.view: 403.
        const accounts = await staffUser(getContainer(), "accounts");
        const writer = await staffUser(getContainer(), "writer");
        for (const who of [accounts, writer]) {
          expect(
            (await api.get("/admin/demand/leads", { headers: who.headers, ...ok })).status,
          ).toBe(403);
        }

        // demand.view without customers.view: the package, no name, phone, area or note.
        const warehouse = await staffUser(getContainer(), "warehouse_stock");
        const hidden = await api.get("/admin/demand/leads", { headers: warehouse.headers, ...ok });
        expect(hidden.status).toBe(200);
        expect(hidden.data.count).toBe(2);
        const hiddenJson = JSON.stringify(hidden.data);
        expect(hiddenJson).toContain(number);
        expect(hiddenJson).not.toMatch(/Rahim|01712345678|Mirpur|Two-storey/);
        const survey = hidden.data.leads.find(
          (l: { lead_number: string }) => l.lead_number === number,
        );
        expect(survey.package.status).toBe("ok");
        // Searching by phone matches the number only without customers.view.
        const probe = await api.get("/admin/demand/leads?q=01712345678", {
          headers: warehouse.headers,
          ...ok,
        });
        expect(probe.data.count).toBe(0);

        const sales = await staffUser(getContainer(), "sales_showroom");
        const full = await api.get("/admin/demand/leads?kind=engineer", {
          headers: sales.headers,
          ...ok,
        });
        expect(full.data.leads).toEqual([
          expect.objectContaining({ kind: "engineer", name: "Rahim Uddin", phone: "01812345678" }),
        ]);
        expect(
          (await api.get("/admin/demand/leads?kind=nope", { headers: sales.headers, ...ok }))
            .status,
        ).toBe(400);
        const byPhone = await api.get("/admin/demand/leads?q=01712345678", {
          headers: sales.headers,
          ...ok,
        });
        expect(byPhone.data.leads.map((l: { lead_number: string }) => l.lead_number)).toEqual([
          number,
        ]);

        // demand.view without demand.edit cannot change it.
        const id = survey.id as string;
        const seo = await staffUser(getContainer(), "content_seo");
        expect(
          (
            await api.post(
              `/admin/demand/leads/${id}`,
              { status: "in_progress" },
              { headers: seo.headers, ...ok },
            )
          ).status,
        ).toBe(403);
        // Validation: nothing to change, or an unknown status.
        for (const body of [{}, { status: "won" }, { status: "closed", name: "x" }]) {
          expect(
            (await api.post(`/admin/demand/leads/${id}`, body, { headers: sales.headers, ...ok }))
              .status,
          ).toBe(400);
        }
        const saved = await api.post(
          `/admin/demand/leads/${id}`,
          { status: "in_progress", note: "Survey on Saturday" },
          { headers: sales.headers, ...ok },
        );
        expect(saved.status).toBe(200);
        expect(saved.data.lead).toMatchObject({
          status: "in_progress",
          staff_note: "Survey on Saturday",
          name: "Rahim Uddin",
        });
        const [entry] = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "demand.lead.update", entity_id: id });
        expect(entry).toMatchObject({
          actor_role: "sales_showroom",
          entity_type: "builder_lead",
          before: { status: "open", staff_note: null },
          after: { status: "in_progress", staff_note: "Survey on Saturday" },
        });
        expect(JSON.stringify(entry)).not.toMatch(/Rahim|01712345678|Mirpur|Two-storey/);

        expect(
          (
            await api.post(
              "/admin/demand/leads/blead_missing",
              { status: "closed" },
              { headers: sales.headers, ...ok },
            )
          ).status,
        ).toBe(404);
      });
    });
  },
});
