import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { asValue } from "@medusajs/framework/awilix";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import runRetries, { retryFailedEmails } from "../../src/jobs/retry-failed-emails";
import runAlerts, { announceProductRequests } from "../../src/jobs/staff-request-alerts";
import { sendBuilderLead } from "../../src/lib/builder-lead";
import { erasePersonalData } from "../../src/lib/personal-data";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const STAFF = ["staff@example.test", "owner@example.test"];
const later = (min: number) => new Date(Date.now() + min * 60_000);
type Row = { template: string; status: string; to: string; data: Record<string, unknown> };

// What staff are told when a customer asks for something (issue 1831).
medusaIntegrationTestRunner({
  env: { STOREFRONT_URL: "https://www.shop.example.test" }, // the admin link is built from it
  testSuite: ({ api, getContainer }) => {
    describe("staff emails about requests (issue 1831)", () => {
      let store: Record<string, string>;
      let brevo: ReturnType<typeof mockBrevo>;
      let realSettings: unknown;
      let recipients: string[];
      let demand: DemandModuleService;

      const rows = async () =>
        (await getContainer()
          .resolve(Modules.NOTIFICATION)
          .listNotifications({})) as unknown as Row[];
      const message = () =>
        api.post(
          "/store/contact",
          { name: "Asha Karim", phone: "01700000001", message: "Is the shop open on Friday?" },
          { headers: store, ...ok },
        );
      const request = (body: object = {}) =>
        api.post(
          "/store/demand/requests",
          {
            product_text: "Call Asha 01700000001",
            name: "Asha Karim",
            phone: "01700000001",
            ...body,
          },
          { headers: store, ...ok },
        );

      beforeEach(async () => {
        resetRateLimits();
        brevo = mockBrevo();
        recipients = STAFF;
        const container = getContainer();
        store = {
          "x-publishable-api-key": (await seedStore(container, client!)).publishableKey,
        };
        demand = container.resolve(DEMAND_MODULE);
        realSettings ??= container.resolve("shop_settings");
        container.register(
          "shop_settings",
          asValue({
            getSetting: async (key: string) =>
              key === "order_alerts" ? { emails: recipients } : null,
          }),
        );
        await configureEmail(container);
      });

      afterEach(() => {
        jest.restoreAllMocks();
        getContainer().register("shop_settings", asValue(realSettings));
      });

      it("a contact message while Brevo is down is sent by the retry; the row holds the ticket's id only", async () => {
        brevo.down = true;
        expect((await message()).status).toBe(201);
        const [ticket] = await demand.listContactTickets({});
        const failed = await rows();
        expect(failed.map((r) => [r.template, r.status, r.to]).sort()).toEqual(
          [...STAFF].sort().map((to) => ["staff-contact-message", "failure", to]),
        );
        for (const r of failed) expect(r.data).toEqual({ entry_id: ticket!.id });
        expect(JSON.stringify(failed)).not.toMatch(/Asha|1700000001|Friday/);

        brevo.down = false;
        await retryFailedEmails(getContainer(), later(11));
        expect(brevo.sent.map((m) => m.to).sort()).toEqual([...STAFF].sort());
        expect(brevo.sent[0]!.text).toContain("Is the shop open on Friday?");
        await retryFailedEmails(getContainer(), later(40));
        expect(brevo.sent).toHaveLength(2);
      });

      it("a ticket erased, taken up or closed before the retry is not emailed any more", async () => {
        recipients = [STAFF[0]!];
        brevo.down = true;
        await message();
        await message();
        await message();
        const [a, b, c] = await demand.listContactTickets({});
        // What an erase leaves (lib/personal-data.ts).
        await demand.updateContactTickets({ id: a!.id, name: "Erased", phone: null, message: "" });
        await demand.updateContactTickets({ id: b!.id, status: "closed" });
        await demand.updateContactTickets({ id: c!.id, status: "in_progress" });
        brevo.down = false;
        await retryFailedEmails(getContainer(), later(11));
        expect(brevo.sent).toHaveLength(0);
        expect((await rows()).map((r) => r.status)).toEqual(["success", "success", "success"]);
      });

      it("a builder lead goes the same way", async () => {
        const lead = await demand.createBuilderLeads({
          lead_number: "R-2026-00001",
          kind: "engineer",
          name: "Asha Karim",
          phone: "01700000001",
          area: "Uttara",
          package: null,
          locale: "bn",
        });
        brevo.down = true;
        await sendBuilderLead(getContainer(), lead.id);
        expect((await rows()).map((r) => r.data)).toEqual(STAFF.map(() => ({ entry_id: lead.id })));
        brevo.down = false;
        await retryFailedEmails(getContainer(), later(11));
        expect(brevo.sent).toHaveLength(2);
        expect(brevo.sent[0]!.subject).toBe("Talk to an engineer R-2026-00001");
        expect(brevo.sent[0]!.text).toContain("Name: Asha Karim");
        expect(brevo.sent[0]!.text).toContain("Area: Uttara");
        // A lead a colleague already has is not announced by a late retry.
        brevo.down = true;
        const other = await demand.createBuilderLeads({
          lead_number: "R-2026-00002",
          kind: "site_survey",
          name: "Asha Karim",
          phone: "01700000001",
          area: "Uttara",
          package: null,
          locale: "en",
        });
        await sendBuilderLead(getContainer(), other.id);
        await demand.updateBuilderLeads({ id: other.id, status: "in_progress" });
        brevo.down = false;
        await retryFailedEmails(getContainer(), later(11));
        expect(brevo.sent).toHaveLength(2);
      });

      it("product requests: one email per address with their number, never who asked; told once", async () => {
        const container = getContainer();
        expect(await announceProductRequests(container, later(2))).toBe(0);
        for (let i = 0; i < 3; i++) expect((await request()).status).toBe(201);
        expect(brevo.sent).toHaveLength(0);
        expect(await announceProductRequests(container, later(2))).toBe(3);
        expect(brevo.sent.map((m) => m.to).sort()).toEqual([...STAFF].sort());
        const [mail] = brevo.sent;
        expect(mail!.subject).toBe("3 new product requests");
        expect(mail!.text).toContain("A product that is not in the catalogue: Quantity: 1");
        expect(mail!.text).toContain("https://admin.shop.example.test/app/demand");
        expect(JSON.stringify([brevo.sent, await rows()])).not.toMatch(/Asha|1700000001/);
        // The next runs have nothing new to tell.
        expect(await announceProductRequests(container, later(12))).toBe(0);
        expect(brevo.sent).toHaveLength(2);
      });

      it("product requests while Brevo is down: retried, and the next run does not repeat them", async () => {
        const container = getContainer();
        recipients = [STAFF[0]!];
        brevo.down = true;
        await request();
        expect(await announceProductRequests(container, later(2))).toBe(1);
        expect(await announceProductRequests(container, later(12))).toBe(0);
        brevo.down = false;
        await retryFailedEmails(container, later(13));
        expect(brevo.sent.map((m) => m.subject)).toEqual(["New product request"]);
      });

      it("after an outage of two hours, two retry jobs at once send each email once", async () => {
        const container = getContainer();
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        recipients = [STAFF[0]!];
        brevo.down = true;
        for (const minute of [1, 31, 61, 91]) {
          resetRateLimits();
          expect((await request()).status).toBe(201);
          await pg.raw(
            `update product_request set created_at = now() + ? * interval '1 minute'
              where created_at = (select max(created_at) from product_request where created_at <= now())`,
            [minute],
          );
          expect(await announceProductRequests(container, later(minute + 4))).toBe(1);
        }
        expect((await rows()).map((r) => r.status)).toEqual(Array(4).fill("failure"));
        const [first] = await demand.listProductRequests({}, { order: { created_at: "ASC" } });
        await demand.updateProductRequests({ id: first!.id, status: "called" });

        brevo.down = false;
        // The jobs take the time from the clock.
        await pg.raw("update notification set created_at = created_at - interval '2 hours'");
        await Promise.all([runRetries(container), runRetries(container)]);
        await runRetries(container);
        expect(brevo.sent.map((m) => m.subject)).toEqual(Array(3).fill("New product request"));
        expect((await rows()).map((r) => r.status)).toEqual(Array(4).fill("success"));
        expect(await announceProductRequests(container, later(125))).toBe(0);
        expect(brevo.sent).toHaveLength(3);
      });

      it("several requests: the sentence says how many; one address that was not told gets them at the next run", async () => {
        const container = getContainer();
        await request();
        await request();
        // The row for the second address is not stored: a database error, or a stop in between.
        const notifications = container.resolve(Modules.NOTIFICATION);
        const create = notifications.createNotifications.bind(notifications);
        const broken = jest
          .spyOn(notifications, "createNotifications")
          .mockImplementation((async (n: { to: string }) => {
            if (n.to === STAFF[1]) throw new Error("the database is gone");
            return create(n as never);
          }) as never);
        expect(await announceProductRequests(container, later(2))).toBe(2);
        expect(brevo.sent.map((m) => m.to)).toEqual([STAFF[0]]);
        expect(brevo.sent[0]!.text).toContain("Customers ask for 2 products.");
        broken.mockRestore();

        expect(await announceProductRequests(container, later(32))).toBe(2);
        expect(brevo.sent.map((m) => m.to)).toEqual(STAFF);
        // An address added later hears of the open requests of the last day, the others do not.
        recipients = [...STAFF, "new@example.test"];
        expect(await announceProductRequests(container, later(62))).toBe(2);
        expect(brevo.sent.map((m) => m.to)).toEqual([...STAFF, "new@example.test"]);
      });

      it("an erased customer's request is not announced, nor sent by a retry", async () => {
        const container = getContainer();
        recipients = [STAFF[0]!];
        const customer = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: "asha@example.test", has_account: true });
        await demand.createProductRequests({
          product_text: "Camera",
          name: "Asha Karim",
          phone: "01700000001",
          quantity: 1,
          customer_id: customer.id,
          locale: "en",
        } as never);
        brevo.down = true;
        expect(await announceProductRequests(container, later(2))).toBe(1);
        await erasePersonalData(container, customer.id, {
          actor: { user_id: null, role: "owner" },
        });
        const [erased] = await demand.listProductRequests({});
        expect(erased).toMatchObject({ status: "open", name: "Erased" });
        brevo.down = false;
        await retryFailedEmails(container, later(13));
        expect(brevo.sent).toHaveLength(0);
        recipients = [STAFF[1]!]; // never told so far
        expect(await announceProductRequests(container, later(32))).toBe(0);
        expect(brevo.sent).toHaveLength(0);
      });

      it("a send that was cut off is repeated by the retry job", async () => {
        const container = getContainer();
        recipients = [STAFF[0]!];
        brevo.down = true;
        await request();
        expect(await announceProductRequests(container, later(2))).toBe(1);
        // What a worker that stopped while sending leaves behind.
        await container
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw("update notification set status = 'pending'");
        brevo.down = false;
        expect(await announceProductRequests(container, later(32))).toBe(0);
        await retryFailedEmails(container, later(5));
        expect(brevo.sent.map((m) => m.subject)).toEqual(["New product request"]);
        expect((await rows()).map((r) => r.status)).toEqual(["success"]);
      });

      it("the job leaves the work to a run that is still going", async () => {
        const container = getContainer();
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await request();
        // Old enough to be announced by the job, which takes the time from the clock.
        await pg.raw("update product_request set created_at = now() - interval '5 minutes'");
        await container
          .resolve(Modules.LOCKING)
          .execute("staff-request-alerts", () => runAlerts(container), { timeout: 5 });
        expect(brevo.sent).toHaveLength(0);
        await runAlerts(container);
        expect(brevo.sent).toHaveLength(2);
      });

      it("handled before the run, or nobody to tell: no email, and nothing marked as told", async () => {
        const container = getContainer();
        await request();
        await request();
        recipients = [];
        expect(await announceProductRequests(container, later(2))).toBe(0);
        recipients = [STAFF[0]!];
        const [first] = await demand.listProductRequests({});
        await demand.updateProductRequests({ id: first!.id, status: "called" });
        expect(await announceProductRequests(container, later(2))).toBe(1);
        expect(brevo.sent.map((m) => m.subject)).toEqual(["New product request"]);
      });
    });
  },
});
