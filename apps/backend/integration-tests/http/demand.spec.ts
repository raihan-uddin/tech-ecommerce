import { medusaIntegrationTestRunner, TestEventUtils } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createInventoryLevelsWorkflow, createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { retryFailedEmails, sweepStockAlerts } from "../../src/jobs/retry-failed-emails";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { backInStockWorkflow } from "../../src/workflows/demand/back-in-stock";
import { DEMAND_EVENTS } from "../../src/workflows/demand/store-demand";
import demandBackInStockEmail from "../../src/subscribers/demand-back-in-stock-email";
import { loadAllClients } from "../helpers/clients";
import { confirmEmail } from "../helpers/email-confirmation";
import { configureEmail, mockBrevo } from "../helpers/email";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

/** The retry job as it runs `min` minutes from now. */
const inMinutes = (min: number) => new Date(Date.now() + min * 60_000);

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("demand: notify me and product requests (#185, #186, #321, #322, #324)", () => {
      let store: Record<string, string>;
      let demand: DemandModuleService;
      let variantId: string;
      let productId: string;
      let inventoryItemId: string;
      let locationId: string;
      let brevo: ReturnType<typeof mockBrevo>;
      const storefrontUrl = process.env.STOREFRONT_URL;

      afterEach(() => {
        jest.restoreAllMocks();
        if (storefrontUrl === undefined) delete process.env.STOREFRONT_URL;
        else process.env.STOREFRONT_URL = storefrontUrl;
      });

      beforeEach(async () => {
        resetRateLimits();
        brevo = mockBrevo();
        process.env.STOREFRONT_URL = "https://shop.example.test";
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        demand = container.resolve(DEMAND_MODULE);
        locationId = seeded.locationIds[0]!;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Dome camera 4MP",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "DOME-4MP",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 3500 }],
                  },
                ],
              },
            ],
          },
        });
        productId = result[0]!.id;
        variantId = result[0]!.variants[0]!.id;
        const { data } = await container.resolve("query").graph({
          entity: "product_variant",
          fields: ["inventory_items.inventory_item_id"],
          filters: { id: variantId },
        });
        inventoryItemId = (data[0] as { inventory_items: { inventory_item_id: string }[] })
          .inventory_items[0]!.inventory_item_id;
        await createInventoryLevelsWorkflow(container).run({
          input: {
            inventory_levels: [
              { inventory_item_id: inventoryItemId, location_id: locationId, stocked_quantity: 0 },
            ],
          },
        });
      });

      const alert = (body: object) =>
        api.post("/store/demand/alerts", body, { headers: store, ...ok });
      const request = (body: object) =>
        api.post("/store/demand/requests", body, { headers: store, ...ok });

      /** Sets the stock in admin and waits for the back-in-stock subscriber. */
      const restock = async (stocked_quantity: number) => {
        const container = getContainer();
        const eventBus = container.resolve(Modules.EVENT_BUS);
        const owner = await staffUser(container, "owner");
        const done = TestEventUtils.waitSubscribersExecution("inventory-level.updated", eventBus);
        const res = await api.post(
          `/admin/inventory-items/${inventoryItemId}/location-levels/${locationId}`,
          { stocked_quantity },
          { headers: owner.headers, ...ok },
        );
        expect(res.status).toBe(200);
        await done;
      };

      /** Alert status by email, once `ready` holds (emails are sent after the stock event). */
      const statuses = async (ready: (s: Record<string, string>) => boolean = () => true) => {
        const read = async () =>
          Object.fromEntries((await demand.listStockAlerts({})).map((a) => [a.email, a.status]));
        for (const end = Date.now() + 8000; Date.now() < end;) {
          const now = await read();
          if (ready(now)) return now;
          await new Promise((r) => setTimeout(r, 100));
        }
        return read();
      };
      const noneSending = (s: Record<string, string>) => !Object.values(s).includes("sending");

      type Notification = { to: string; status: string; data: Record<string, unknown> };
      const notifications = async (status?: string) => {
        const service = getContainer().resolve(Modules.NOTIFICATION);
        for (const end = Date.now() + 8000; Date.now() < end;) {
          const rows = (await service.listNotifications({})) as unknown as Notification[];
          if (rows.length && rows.every((r) => r.status === (status ?? r.status))) return rows;
          await new Promise((r) => setTimeout(r, 100));
        }
        return (await service.listNotifications({})) as unknown as Notification[];
      };

      it("store: a guest signs up once per product; the answer holds no personal data", async () => {
        const body = {
          variant_id: variantId,
          email: " Rahim@Example.com ",
          phone: "+880 1712-345678",
        };
        const first = await alert(body);
        expect(first.status).toBe(201);
        expect(first.data).toEqual({ ok: true });
        expect((await alert(body)).data).toEqual({ ok: true }); // duplicate: same answer
        const rows = await demand.listStockAlerts({});
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          variant_id: variantId,
          product_id: productId,
          email: "rahim@example.com",
          phone: "01712345678",
          status: "active",
          locale: "en",
        });
      });

      it("store: validation, unknown product, honeypot and rate limit", async () => {
        expect((await alert({ variant_id: variantId, email: "nope" })).status).toBe(400);
        expect(
          (await alert({ variant_id: variantId, email: "a@b.co", phone: "01212345678" })).status,
        ).toBe(400);
        expect((await alert({ variant_id: variantId, email: "a@b.co", extra: 1 })).status).toBe(
          400,
        );
        expect((await alert({ variant_id: "variant_missing", email: "a@b.co" })).status).toBe(404);
        // A bot filling the hidden field gets the normal answer and nothing is stored.
        expect(
          (await alert({ variant_id: variantId, email: "bot@b.co", website: "x" })).status,
        ).toBe(201);
        expect(await demand.listStockAlerts({ email: "bot@b.co" })).toHaveLength(0);

        const statuses: number[] = [];
        for (let i = 0; i < 11; i++) {
          statuses.push((await alert({ variant_id: variantId, email: "same@b.co" })).status);
        }
        expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true);
        expect(statuses[10]).toBe(429);
      });

      it("store: product request with a product or free text; BD mobile required", async () => {
        const res = await request({
          variant_id: variantId,
          quantity: 3,
          name: "Karim",
          phone: "০১৮১২৩৪৫৬৭৮",
          note: "Need 3 for a shop",
          locale: "bn",
        });
        expect(res.status).toBe(201);
        expect(res.data).toEqual({ ok: true });
        expect(
          (await request({ product_text: "Hikvision 8MP bullet", name: "K", phone: "01812345678" }))
            .status,
        ).toBe(201);
        expect((await request({ name: "K", phone: "01812345678" })).status).toBe(400); // no product
        expect((await request({ product_text: "Any", name: "K", phone: "12345" })).status).toBe(
          400,
        );
        const rows = await demand.listProductRequests({}, { order: { created_at: "ASC" } });
        expect(rows).toHaveLength(2);
        expect(rows[0]).toMatchObject({
          product_id: productId,
          phone: "01812345678",
          quantity: 3,
          status: "open",
          locale: "bn",
        });
        expect(rows[1]).toMatchObject({ product_text: "Hikvision 8MP bullet", quantity: 1 });
      });

      it("admin: summary, lists with filters and pagination; demand.view only", async () => {
        const container = getContainer();
        await alert({ variant_id: variantId, email: "one@example.com" });
        await alert({ variant_id: variantId, email: "two@example.com", phone: "01712345678" });
        await request({ variant_id: variantId, name: "Karim", phone: "01812345678" });
        await request({ product_text: "Rack 9U", name: "Rahim", phone: "01912345678" });

        const support = await staffUser(container, "support_readonly"); // demand.view
        const accounts = await staffUser(container, "accounts"); // no demand keys
        const get = (path: string, h: object) => api.get(path, { headers: h, ...ok });

        const summary = await get("/admin/demand/summary", support.headers);
        expect(summary.status).toBe(200);
        expect(summary.data).toEqual({
          alerts_active: 2,
          requests_open: 2,
          requests_called: 0,
          created_last_7d: 4,
        });

        const alerts = await get("/admin/demand/alerts?limit=1&offset=0", support.headers);
        expect(alerts.status).toBe(200);
        expect(alerts.data.count).toBe(2);
        expect(alerts.data.alerts).toHaveLength(1);
        expect(alerts.data.alerts[0]).toMatchObject({
          email: "two@example.com", // newest first
          phone: "01712345678",
          product_title: "Dome camera 4MP",
          sku: "DOME-4MP",
          status: "active",
          notified_at: null,
        });
        const byPhone = await get("/admin/demand/alerts?q=%2B8801712345678", support.headers);
        expect(byPhone.data.alerts.map((a: { email: string }) => a.email)).toEqual([
          "two@example.com",
        ]);
        const byProduct = await get("/admin/demand/requests?q=dome", support.headers);
        expect(byProduct.data.requests.map((r: { name: string }) => r.name)).toEqual(["Karim"]);
        const byText = await get("/admin/demand/requests?q=rack&status=open", support.headers);
        expect(byText.data).toMatchObject({ count: 1, requests: [{ name: "Rahim", sku: null }] });
        expect((await get("/admin/demand/requests?status=bogus", support.headers)).status).toBe(
          400,
        );
        expect((await get("/admin/demand/alerts?limit=500", support.headers)).status).toBe(400);

        for (const path of [
          "/admin/demand/summary",
          "/admin/demand/alerts",
          "/admin/demand/requests",
        ]) {
          expect((await get(path, accounts.headers)).status).toBe(403);
        }
        expect((await api.get("/admin/demand/alerts", ok)).status).toBe(401);
      });

      it("admin: without customers.view no contact details, and q cannot match them", async () => {
        const container = getContainer();
        await alert({ variant_id: variantId, email: "two@example.com", phone: "01712345678" });
        await request({
          variant_id: variantId,
          name: "Karim",
          phone: "01812345678",
          email: "k@x.co",
          note: "call me on 01555000111",
        });
        await request({ product_text: "Rack 9U", name: "Rahim", phone: "01912345678" });
        const warehouse = await staffUser(container, "warehouse_stock"); // demand.view only
        const get = (path: string) => api.get(path, { headers: warehouse.headers, ...ok });

        const alerts = await get("/admin/demand/alerts");
        expect(alerts.status).toBe(200);
        expect(alerts.data.alerts).toHaveLength(1);
        expect(alerts.data.alerts[0]).toMatchObject({
          product_title: "Dome camera 4MP",
          sku: "DOME-4MP",
        });
        expect(alerts.data.alerts[0]).not.toHaveProperty("email");
        expect(alerts.data.alerts[0]).not.toHaveProperty("phone");

        const requests = await get("/admin/demand/requests");
        expect(requests.data.count).toBe(2);
        for (const r of requests.data.requests) {
          for (const f of ["name", "phone", "email", "note"]) expect(r).not.toHaveProperty(f);
          expect(r).toHaveProperty("staff_note"); // staff notes stay visible
        }
        expect(JSON.stringify(requests.data)).not.toMatch(
          /1812345678|1912345678|1555000111|Karim|Rahim|k@x\.co/,
        );

        // A contact search confirms nothing; a product search still works.
        for (const q of ["01812345678", "Karim", "k@x.co", "two@example.com", "01712345678"]) {
          expect((await get(`/admin/demand/requests?q=${encodeURIComponent(q)}`)).data.count).toBe(
            0,
          );
          expect((await get(`/admin/demand/alerts?q=${encodeURIComponent(q)}`)).data.count).toBe(0);
        }
        expect((await get("/admin/demand/requests?q=dome")).data.count).toBe(1);
        expect((await get("/admin/demand/requests?q=rack")).data.count).toBe(1);
        expect((await get("/admin/demand/alerts?q=DOME-4MP")).data.count).toBe(1);
      });

      it("admin: status takes a comma list (the board's Done filter)", async () => {
        const container = getContainer();
        for (const name of ["A", "B", "C"]) {
          await request({ product_text: `Item ${name}`, name, phone: "01812345678" });
        }
        const rows = await demand.listProductRequests({}, { order: { created_at: "ASC" } });
        await demand.updateProductRequests([
          { id: rows[0]!.id, status: "fulfilled" },
          { id: rows[1]!.id, status: "closed" },
        ]);
        const support = await staffUser(container, "support_readonly");
        const get = (path: string) => api.get(path, { headers: support.headers, ...ok });
        const done = await get("/admin/demand/requests?status=fulfilled,closed");
        expect(done.status).toBe(200);
        expect(done.data.requests.map((r: { name: string }) => r.name).sort()).toEqual(["A", "B"]);
        expect((await get("/admin/demand/requests?status=open")).data.count).toBe(1);
        expect((await get("/admin/demand/requests?status=closed,bogus")).status).toBe(400);
        expect((await get("/admin/demand/alerts?status=active,cancelled")).status).toBe(200);
      });

      it("store: a per-IP cap applies before validation, so junk bodies are counted too", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 121; i++) statuses.push((await alert({ junk: i })).status);
        expect(statuses.slice(0, 120).every((s) => s === 400)).toBe(true);
        expect(statuses[120]).toBe(429);
      });

      it("admin: request and alert status changes need demand.edit and are audited", async () => {
        const container = getContainer();
        await request({ variant_id: variantId, name: "Karim", phone: "01812345678", note: "asap" });
        await alert({ variant_id: variantId, email: "one@example.com" });
        const [req] = await demand.listProductRequests({});
        const [al] = await demand.listStockAlerts({});
        const sales = await staffUser(container, "sales_showroom"); // demand.edit
        const support = await staffUser(container, "support_readonly"); // view only
        const post = (path: string, body: object, h: object) =>
          api.post(path, body, { headers: h, ...ok });

        expect(
          (await post(`/admin/demand/requests/${req!.id}`, { status: "called" }, support.headers))
            .status,
        ).toBe(403);
        expect(
          (await post(`/admin/demand/requests/${req!.id}`, { status: "done" }, sales.headers))
            .status,
        ).toBe(400);
        expect((await post(`/admin/demand/requests/${req!.id}`, {}, sales.headers)).status).toBe(
          400,
        );
        expect(
          (await post("/admin/demand/requests/preq_missing", { status: "called" }, sales.headers))
            .status,
        ).toBe(404);

        const res = await post(
          `/admin/demand/requests/${req!.id}`,
          { status: "called", note: "Called, will visit Saturday" },
          sales.headers,
        );
        expect(res.status).toBe(200);
        expect(res.data.request).toMatchObject({
          id: req!.id,
          status: "called",
          note: "asap", // the customer's note is unchanged
          staff_note: "Called, will visit Saturday",
        });

        expect(
          (await post(`/admin/demand/alerts/${al!.id}`, { status: "sending" }, sales.headers))
            .status,
        ).toBe(400);
        expect(
          (await post(`/admin/demand/alerts/${al!.id}`, { status: "cancelled" }, support.headers))
            .status,
        ).toBe(403);
        const cancelled = await post(
          `/admin/demand/alerts/${al!.id}`,
          { status: "cancelled" },
          sales.headers,
        );
        expect(cancelled.status).toBe(200);
        expect(cancelled.data.alert).toMatchObject({ id: al!.id, status: "cancelled" });

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const [reqEntry] = await audit.listAuditEntries({ action: "demand.request.update" });
        expect(reqEntry).toMatchObject({
          actor_user_id: sales.user.id,
          actor_role: "sales_showroom",
          entity_type: "product_request",
          entity_id: req!.id,
          before: { status: "open", staff_note: null },
          after: { status: "called", staff_note: "Called, will visit Saturday" },
        });
        const alertEntries = await audit.listAuditEntries({ entity_id: al!.id });
        expect(alertEntries.map((e) => e.action)).toEqual(["demand.alert.update"]); // once, not twice
        expect(await audit.listAuditEntries({ entity_id: req!.id })).toHaveLength(1);
      });

      it("back in stock: 0 → >0 hands active alerts over once, one email each, in sign-up order", async () => {
        const container = getContainer();
        await configureEmail(container);
        await alert({ variant_id: variantId, email: "one@example.com" });
        await alert({ variant_id: variantId, email: "two@example.com" });
        const [cancelled] = await demand.listStockAlerts({ email: "two@example.com" });
        await demand.updateStockAlerts({ id: cancelled!.id, status: "cancelled" });
        await alert({ variant_id: variantId, email: "three@example.com" });

        const emit = jest.spyOn(container.resolve(Modules.EVENT_BUS), "emit");

        await restock(0); // still nothing to sell: nothing happens
        expect((await demand.listStockAlerts({ status: "active" })).length).toBe(2);

        await restock(5);
        expect(await statuses(noneSending)).toEqual({
          "one@example.com": "notified",
          "two@example.com": "cancelled",
          "three@example.com": "notified",
        });
        const events = () =>
          emit.mock.calls
            .flatMap(([m]) => (Array.isArray(m) ? m : [m]))
            .filter((m) => (m as { name: string }).name === DEMAND_EVENTS.backInStock);
        // One event lists the alerts in sign-up order; its subscriber sends them one after another,
        // so the emails keep that order (issue 857). Ids only, no PII.
        expect(events()).toHaveLength(1);
        const data = (events()[0] as { data: { ids: string[] } }).data;
        expect(Object.keys(data)).toEqual(["ids"]);
        const byEmail = Object.fromEntries(
          (await demand.listStockAlerts({})).map((a) => [a.id, a.email]),
        );
        expect(data.ids.map((id) => byEmail[id])).toEqual(["one@example.com", "three@example.com"]);
        expect(brevo.sent.map((m) => m.to)).toEqual(["one@example.com", "three@example.com"]);

        await restock(6); // already handed over: no second send
        expect(events()).toHaveLength(1);
        expect(brevo.sent).toHaveLength(2);
      });

      it("back in stock: a released reservation (cancelled order) also counts", async () => {
        const container = getContainer();
        await configureEmail(container);
        const owner = await staffUser(container, "owner");
        const eventBus = container.resolve(Modules.EVENT_BUS);
        const h = { headers: owner.headers, ...ok };
        await restock(1);
        const reservation = await api.post(
          "/admin/reservations",
          { inventory_item_id: inventoryItemId, location_id: locationId, quantity: 1 },
          h,
        );
        expect(reservation.status).toBe(200);
        await alert({ variant_id: variantId, email: "one@example.com" }); // 0 available now

        const done = TestEventUtils.waitSubscribersExecution("reservation-item.deleted", eventBus);
        expect(
          (await api.delete(`/admin/reservations/${reservation.data.reservation.id}`, h)).status,
        ).toBe(200);
        await done;
        expect(await statuses(noneSending)).toEqual({ "one@example.com": "notified" });
      });

      it("back-in-stock email: product, price and link in the alert's language; alert notified", async () => {
        const container = getContainer();
        await configureEmail(container);
        await alert({ variant_id: variantId, email: "en@example.com" });
        await alert({ variant_id: variantId, email: "bn@example.com", locale: "bn" });

        await restock(5);
        expect(await statuses(noneSending)).toEqual({
          "en@example.com": "notified",
          "bn@example.com": "notified",
        });
        for (const a of await demand.listStockAlerts({})) expect(a.notified_at).toBeTruthy();

        const en = brevo.sent.find((m) => m.to === "en@example.com")!;
        expect(en.subject).toBe("Back in stock: Dome camera 4MP");
        expect(en.text).toContain("Price: ৳3,500");
        expect(en.text).toContain("View product: https://shop.example.test/dome-camera-4mp");
        expect(en.text).toContain("This email address was entered in our shop");
        expect(en.html).toContain('lang="en"');

        const bn = brevo.sent.find((m) => m.to === "bn@example.com")!;
        expect(bn.subject).toBe("স্টকে এসেছে: Dome camera 4MP");
        expect(bn.text).toContain("দাম: ৳3,500");
        expect(bn.text).toContain("https://shop.example.test/bn/dome-camera-4mp");
        expect(bn.html).toContain('lang="bn"');

        // The notification table stores ids only; the email is rebuilt at send time.
        const rows = await notifications("success");
        expect(rows).toHaveLength(2);
        for (const r of rows) {
          expect(Object.keys(r.data).sort()).toEqual(["locale", "stock_alert_id"]);
        }
      });

      it("back-in-stock email: retried like order emails, then the alert is failed", async () => {
        const container = getContainer();
        await configureEmail(container);
        brevo.down = true;
        await alert({ variant_id: variantId, email: "one@example.com" });
        await restock(5);
        expect((await notifications("failure"))[0]!.status).toBe("failure");

        for (const min of [10, 30, 60, 240]) await retryFailedEmails(container, inMinutes(min));
        expect(await statuses()).toEqual({ "one@example.com": "sending" }); // 5 of 6 tries used

        await retryFailedEmails(container, inMinutes(719)); // too early for the last try
        await sweepStockAlerts(container); // and its email is queued: not handed over again
        expect(await statuses()).toEqual({ "one@example.com": "sending" });
        await retryFailedEmails(container, inMinutes(720)); // the last try
        expect(await statuses()).toEqual({ "one@example.com": "failed" });

        brevo.down = false;
        await retryFailedEmails(container, inMinutes(1400)); // nothing left to retry
        await sweepStockAlerts(container); // a failed alert is not picked up again
        expect(brevo.sent).toHaveLength(0);
        expect(await statuses()).toEqual({ "one@example.com": "failed" });
      });

      it("back-in-stock email: a retry that works marks the alert notified", async () => {
        const container = getContainer();
        await configureEmail(container);
        brevo.down = true;
        await alert({ variant_id: variantId, email: "one@example.com" });
        await restock(5);
        await notifications("failure");

        brevo.down = false;
        await retryFailedEmails(container, inMinutes(10));
        expect(await statuses()).toEqual({ "one@example.com": "notified" });
        expect(brevo.sent).toHaveLength(1);
      });

      it("back-in-stock email: sold out again while it waited: sent only once stock is back", async () => {
        const container = getContainer();
        await configureEmail(container);
        brevo.down = true;
        await alert({ variant_id: variantId, email: "one@example.com" });
        await restock(5);
        await notifications("failure");
        brevo.down = false;

        await restock(0);
        await retryFailedEmails(container, inMinutes(10));
        expect(brevo.sent).toHaveLength(0);
        expect(await statuses()).toEqual({ "one@example.com": "sending" });

        await restock(5);
        await retryFailedEmails(container, inMinutes(20)); // no try was used up
        expect(brevo.sent).toHaveLength(1);
        expect(await statuses()).toEqual({ "one@example.com": "notified" });
      });

      it("back-in-stock email: asked again during an outage: still one email", async () => {
        const container = getContainer();
        await configureEmail(container);
        brevo.down = true;
        await alert({ variant_id: variantId, email: "one@example.com" });
        await restock(5);
        await notifications("failure");
        await demand.createStockAlerts({
          variant_id: variantId,
          product_id: (await demand.listStockAlerts({}))[0]!.product_id,
          email: "one@example.com",
          locale: "en",
        });
        await sweepStockAlerts(container);
        for (let i = 0; i < 100 && (await notifications("failure")).length < 2; i++)
          await new Promise((r) => setTimeout(r, 50));
        expect(await notifications("failure")).toHaveLength(2);

        brevo.down = false;
        for (const min of [10, 30, 60, 240, 720])
          await retryFailedEmails(container, inMinutes(min));
        await sweepStockAlerts(container);
        expect(brevo.sent).toHaveLength(1);
        expect((await demand.listStockAlerts({})).map((a) => a.status)).toEqual([
          "notified",
          "notified",
        ]);
      });

      it("back-in-stock email: without the email connector the alert waits for the next run", async () => {
        const container = getContainer();
        const warn = jest.spyOn(container.resolve("logger"), "warn");
        await alert({ variant_id: variantId, email: "one@example.com" });
        await restock(5);
        expect(await statuses()).toEqual({ "one@example.com": "active" });
        const warned = warn.mock.calls.map(([m]) => String(m)).filter((m) => /stock alert/.test(m));
        expect(warned).toHaveLength(1);
        expect(warned[0]).not.toContain("one@example.com"); // a count, never the address

        await configureEmail(container);
        await sweepStockAlerts(container); // the scheduled job
        expect(await statuses(noneSending)).toEqual({ "one@example.com": "notified" });
        expect(brevo.sent).toHaveLength(1);
      });

      it("back-in-stock email: an alert left in sending for a day becomes failed", async () => {
        const container = getContainer();
        await alert({ variant_id: variantId, email: "one@example.com" });
        const [row] = await demand.listStockAlerts({});
        await demand.updateStockAlerts({ id: row!.id, status: "sending" }); // its event was lost

        await sweepStockAlerts(container);
        expect(await statuses()).toEqual({ "one@example.com": "sending" }); // still within a day

        const later = Date.now() + 25 * 60 * 60 * 1000;
        const now = jest.spyOn(Date, "now").mockReturnValue(later);
        await sweepStockAlerts(container);
        now.mockRestore();
        expect(await statuses()).toEqual({ "one@example.com": "failed" });
      });

      it("back in stock: Notify me off sends nothing and keeps the alerts; on again sends them (#1430)", async () => {
        const container = getContainer();
        await configureEmail(container);
        await alert({ variant_id: variantId, email: "one@example.com" });
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const row = await settings.createShopSettings({
          key: "demand",
          value: { notify_me: false, product_requests: true },
        });

        await restock(5);
        await sweepStockAlerts(container); // the scheduled job does not send either
        expect(await statuses()).toEqual({ "one@example.com": "active" }); // kept, not cancelled
        expect(brevo.sent).toHaveLength(0);

        await settings.updateShopSettings({
          id: row.id,
          value: { notify_me: true, product_requests: true },
        });
        await sweepStockAlerts(container);
        expect(await statuses(noneSending)).toEqual({ "one@example.com": "notified" });
        expect(brevo.sent).toHaveLength(1);
      });

      it("store: a demand toggle that is off refuses new sign-ups and requests", async () => {
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const body = { variant_id: variantId, email: "one@example.com" };
        const ask = { product_text: "Fingerprint lock", name: "Karim", phone: "01812345678" };
        const flags = async () =>
          (await api.get("/store/settings/storefront", { headers: store })).data.storefront.demand;
        expect(await flags()).toEqual({ notify_me: true, product_requests: true }); // never set

        const row = await settings.createShopSettings({
          key: "demand",
          value: { notify_me: false, product_requests: true },
        });
        const refused = await alert(body);
        expect(refused.status).toBe(400);
        expect(refused.data.message).toBe("Stock alerts are turned off for this shop");
        expect((await request(ask)).status).toBe(201);
        expect(await demand.listStockAlerts({})).toHaveLength(0);
        expect(await flags()).toEqual({ notify_me: false, product_requests: true });

        await settings.updateShopSettings({
          id: row.id,
          value: { notify_me: true, product_requests: false },
        });
        expect((await alert(body)).status).toBe(201);
        const refusedRequest = await request(ask);
        expect(refusedRequest.status).toBe(400);
        expect(refusedRequest.data.message).toBe("Product requests are turned off for this shop");
        expect(await demand.listProductRequests({})).toHaveLength(1);
        expect(await flags()).toEqual({ notify_me: true, product_requests: false });
      });

      it("back in stock: one email per address when a guest and an account wait with it (issue 1095)", async () => {
        const container = getContainer();
        await configureEmail(container);
        const word = ["one", "mail", "1095"].join("-");
        const { data } = await api.post("/auth/customer/phonepass/register", {
          phone: "01711000009",
          password: word,
        });
        await api.post(
          "/store/customers",
          { email: "shared@example.test" },
          { headers: { ...store, authorization: `Bearer ${data.token as string}` } },
        );
        // The account's address is confirmed (issue 1588); the registration's link is not counted.
        await confirmEmail(container, "shared@example.test");
        for (let i = 0; i < 100 && !brevo.sent.length; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        brevo.sent.length = 0;
        const login = await api.post("/auth/customer/phonepass", {
          identifier: "01711000009",
          password: word,
        });
        const member = {
          headers: { ...store, authorization: `Bearer ${login.data.token}` },
          ...ok,
        };
        const body = { variant_id: variantId, email: "shared@example.test" };

        // A guest first, then the account holder with the same email: two rows, one each.
        expect((await alert(body)).status).toBe(201);
        expect((await api.post("/store/demand/alerts", body, member)).status).toBe(201);
        // Another guest sign-up with that email adds nothing.
        expect((await alert(body)).status).toBe(201);
        const rows = await demand.listStockAlerts({ status: "active" });
        expect(rows).toHaveLength(2);
        expect(rows.filter((r) => r.customer_id).length).toBe(1);

        const emit = jest.spyOn(container.resolve(Modules.EVENT_BUS), "emit");
        await restock(5);
        const done = async () => {
          for (const end = Date.now() + 8000; Date.now() < end;) {
            const all = await demand.listStockAlerts({});
            if (all.every((a) => a.status === "notified")) return all;
            await new Promise((r) => setTimeout(r, 100));
          }
          return demand.listStockAlerts({});
        };
        const settled = await done();
        expect(settled.map((a) => a.status)).toEqual(["notified", "notified"]);
        for (const a of settled) expect(a.notified_at).toBeTruthy();
        const events = emit.mock.calls
          .flatMap(([m]) => (Array.isArray(m) ? m : [m]))
          .filter((m) => (m as { name: string }).name === DEMAND_EVENTS.backInStock);
        expect(events).toHaveLength(1);
        expect(brevo.sent.map((m) => m.to)).toEqual(["shared@example.test"]);
      });

      /** A signed-in customer with this email; the registration's confirm link is left out. */
      async function member(phone: string, email: string) {
        const word = ["gate", "1588", "alerts"].join("-");
        const { data } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: word,
        });
        await api.post(
          "/store/customers",
          { email },
          { headers: { ...store, authorization: `Bearer ${data.token as string}` } },
        );
        for (let i = 0; i < 100 && !brevo.sent.length; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        brevo.sent.length = 0;
        const login = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password: word,
        });
        return { ...store, authorization: `Bearer ${login.data.token as string}` };
      }

      it("back in stock: an account's alert goes only to its confirmed address; it waits, then a sweep sends it (issue 1588)", async () => {
        const container = getContainer();
        await configureEmail(container);
        const me = await member("01711158821", "mine@example.test");
        const other = await member("01711158822", "other@example.test");
        await confirmEmail(container, "other@example.test");
        const post = (email: string, headers: object) =>
          api.post("/store/demand/alerts", { variant_id: variantId, email }, { headers, ...ok });
        expect((await post("mine@example.test", me)).status).toBe(201);
        // A signed-in customer who types another address: it goes to the account's (issue 1718).
        expect((await post("typed@example.com", other)).status).toBe(201);
        expect((await alert({ variant_id: variantId, email: "guest@example.com" })).status).toBe(
          201,
        );

        await restock(5);
        expect(await statuses(noneSending)).toEqual({
          "mine@example.test": "active",
          "other@example.test": "notified",
          "guest@example.com": "notified",
        });
        expect(brevo.sent.map((m) => m.to)).toEqual(["other@example.test", "guest@example.com"]);

        // Confirmed: the next sweep (the scheduled job) sends the alert that waited.
        await confirmEmail(container, "mine@example.test");
        await sweepStockAlerts(container);
        expect(await statuses((s) => s["mine@example.test"] === "notified")).toEqual({
          "mine@example.test": "notified",
          "other@example.test": "notified",
          "guest@example.com": "notified",
        });
        expect(brevo.sent.map((m) => m.to)).toEqual([
          "other@example.test",
          "guest@example.com",
          "mine@example.test",
        ]);
      });

      it("a customer's alert goes to the account's email, whatever was typed; a guest's is never changed (issue 1718)", async () => {
        const container = getContainer();
        await configureEmail(container);
        const post = (email: string, headers: object) =>
          api.post("/store/demand/alerts", { variant_id: variantId, email }, { headers, ...ok });
        const first = await member("01711158831", "first@example.test");
        const second = await member("01711158832", "second@example.test");
        await confirmEmail(container, "first@example.test");
        await confirmEmail(container, "second@example.test");
        for (const [email, headers] of [
          ["typed1@example.com", first],
          ["first@example.test", first],
          ["second@example.test", second],
          ["typed2@example.com", second],
          // Guests with the same addresses: rows of their own, or nothing new.
          ["typed1@example.com", store],
          ["first@example.test", store],
        ] as const) {
          expect((await post(email, headers)).status).toBe(201);
        }
        const rows = await demand.listStockAlerts({});
        expect(rows.map((r) => [r.email, !!r.customer_id]).sort()).toEqual([
          ["first@example.test", true],
          ["second@example.test", true],
          ["typed1@example.com", false],
        ]);

        await restock(5);
        expect(await statuses(noneSending)).toEqual({
          "first@example.test": "notified",
          "second@example.test": "notified",
          "typed1@example.com": "notified",
        });
        expect(brevo.sent.map((m) => m.to).sort()).toEqual([
          "first@example.test",
          "second@example.test",
          "typed1@example.com",
        ]);
      });

      it("back-in-stock email: an address changed after the hand-over is checked again (issue 1588)", async () => {
        const container = getContainer();
        await configureEmail(container);
        const me = await member("01711158833", "mine@example.test");
        const customerId = await confirmEmail(container, "mine@example.test");
        expect(me).toBeTruthy();
        const row = await demand.createStockAlerts({
          variant_id: variantId,
          product_id: "prod_any",
          email: "typed@example.com",
          customer_id: customerId,
          status: "sending",
        });
        await demandBackInStockEmail({
          event: { name: DEMAND_EVENTS.backInStock, data: { ids: [row.id] } },
          container,
        } as unknown as Parameters<typeof demandBackInStockEmail>[0]);
        expect(brevo.sent).toHaveLength(0);
      });

      it("re-arm: a notified alert waits again and gets a fresh email; demand.edit; audited (issue 857)", async () => {
        const container = getContainer();
        await configureEmail(container);
        await alert({ variant_id: variantId, email: "one@example.com" });
        await restock(5);
        expect(await statuses(noneSending)).toEqual({ "one@example.com": "notified" });
        expect(brevo.sent).toHaveLength(1);
        const [al] = await demand.listStockAlerts({});
        const sales = await staffUser(container, "sales_showroom"); // demand.edit
        const support = await staffUser(container, "support_readonly"); // view only
        const rearm = (h: object) =>
          api.post(`/admin/demand/alerts/${al!.id}`, { status: "active" }, { headers: h, ...ok });

        expect((await rearm(support.headers)).status).toBe(403);
        const res = await rearm(sales.headers);
        expect(res.status).toBe(200);
        expect(res.data.alert).toMatchObject({ id: al!.id, status: "active", notified_at: null });

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const entries = await audit.listAuditEntries({ entity_id: al!.id });
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          action: "demand.alert.rearm",
          actor_user_id: sales.user.id,
          entity_type: "stock_alert",
          before: { status: "notified", rearm_count: 0 },
          after: { status: "active", notified_at: null, rearm_count: 1 },
        });

        // Still in stock: the scheduled job hands it over again, under a new email key.
        await sweepStockAlerts(container);
        expect(await statuses(noneSending)).toEqual({ "one@example.com": "notified" });
        expect(brevo.sent.map((m) => m.to)).toEqual(["one@example.com", "one@example.com"]);
        const rows = (await notifications("success")) as unknown as { idempotency_key: string }[];
        expect(rows.map((r) => r.idempotency_key).sort()).toEqual([
          `back-in-stock:${al!.id}`,
          `back-in-stock:${al!.id}:1`,
        ]);
      });

      it("re-arm: only a notified or failed alert, and not while the customer waits again (issue 857)", async () => {
        const container = getContainer();
        const sales = await staffUser(container, "sales_showroom");
        const rearm = (id: string) =>
          api.post(
            `/admin/demand/alerts/${id}`,
            { status: "active" },
            { headers: sales.headers, ...ok },
          );
        await alert({ variant_id: variantId, email: "one@example.com" });
        await alert({ variant_id: variantId, email: "two@example.com" });
        await alert({ variant_id: variantId, email: "three@example.com" });
        const by = async (email: string) => (await demand.listStockAlerts({ email }))[0]!;
        const one = await by("one@example.com");
        const two = await by("two@example.com");
        const three = await by("three@example.com");

        expect((await rearm(one.id)).status).toBe(400); // still waiting
        await demand.updateStockAlerts({ id: one.id, status: "cancelled" });
        const cancelled = await rearm(one.id);
        expect(cancelled.status).toBe(400);
        expect(cancelled.data.message).toBe("Only a notified or failed alert can be re-armed");

        await demand.updateStockAlerts({ id: two.id, status: "failed" });
        expect((await rearm(two.id)).status).toBe(200);
        expect((await by("two@example.com")).rearm_count).toBe(1);

        // Notified, and the same guest signed up again: one waiting row per address and product.
        await demand.updateStockAlerts({ id: three.id, status: "notified" });
        expect((await alert({ variant_id: variantId, email: "three@example.com" })).status).toBe(
          201,
        );
        const dup = await rearm(three.id);
        expect(dup.status).toBe(422);
        expect(dup.data.message).toBe("This customer is already waiting for this product");
        expect((await demand.retrieveStockAlert(three.id)).status).toBe("notified");
        // The same sign-up landing between the check and the write: the unique index answers.
        jest.spyOn(demand, "listStockAlerts").mockResolvedValueOnce([]);
        const raced = await rearm(three.id);
        expect(raced.status).toBe(422);
        expect(raced.data.message).toBe("This customer is already waiting for this product");
        expect(JSON.stringify(raced.data)).not.toContain("three@example.com"); // no address leaks
        expect((await demand.retrieveStockAlert(three.id)).status).toBe("notified");

        const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        expect(await audit.listAuditEntries({ action: "demand.alert.rearm" })).toHaveLength(1);
      });

      it("back in stock: two concurrent runs send each alert once, in sign-up order (issue 857)", async () => {
        const container = getContainer();
        const emails = ["a", "b", "c", "d", "e", "f"].map((x) => `${x}@example.com`);
        for (const email of emails) await alert({ variant_id: variantId, email });
        await restock(5); // no email connector yet: all wait
        expect(Object.values(await statuses())).toEqual(emails.map(() => "active"));
        await configureEmail(container);

        const emit = jest.spyOn(container.resolve(Modules.EVENT_BUS), "emit");
        const run = () =>
          backInStockWorkflow(container).run({ input: { variant_ids: [variantId] } });
        const [first, second] = await Promise.all([run(), run()]);
        // One run claims the whole queue; the other waits for it and finds nothing left.
        expect([first.result.length, second.result.length].sort()).toEqual([0, emails.length]);

        expect(await statuses(noneSending)).toEqual(
          Object.fromEntries(emails.map((e) => [e, "notified"])),
        );
        const ids = emit.mock.calls
          .flatMap(([m]) => (Array.isArray(m) ? m : [m]))
          .filter((m) => (m as { name: string }).name === DEMAND_EVENTS.backInStock)
          .flatMap((m) => (m as { data: { ids: string[] } }).data.ids);
        expect(new Set(ids).size).toBe(emails.length);
        expect(ids).toHaveLength(emails.length);
        expect(brevo.sent.map((m) => m.to)).toEqual(emails);
      });

      it("back in stock: overlapping runs on two products send each alert once, without errors (issue 857)", async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Bullet camera 2MP",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "BULLET-2MP",
                    options: { Default: "Default" },
                    manage_inventory: false, // always sellable
                    prices: [{ currency_code: "bdt", amount: 2500 }],
                  },
                ],
              },
            ],
          },
        });
        const v2 = result[0]!.variants[0]!.id;
        const emails = ["a", "b", "c", "d"].map((x) => `${x}@example.com`);
        for (const [i, email] of emails.entries())
          await alert({ variant_id: i % 2 ? v2 : variantId, email });
        await restock(5); // no email connector yet: all wait
        await configureEmail(container);

        const run = (variant_ids: string[]) =>
          backInStockWorkflow(container).run({ input: { variant_ids } });
        const runs = await Promise.all([run([variantId, v2]), run([v2, variantId])]);
        for (const r of runs) expect(r.errors ?? []).toEqual([]);
        expect(runs.flatMap((r) => r.result).sort()).toEqual(
          (await demand.listStockAlerts({})).map((a) => a.id).sort(),
        );
        expect(await statuses(noneSending)).toEqual(
          Object.fromEntries(emails.map((e) => [e, "notified"])),
        );
        expect(brevo.sent.map((m) => m.to).sort()).toEqual(emails);
      });

      it("back-in-stock email: one failed lookup does not drop the rest; the sweep re-queues it (issue 857)", async () => {
        const container = getContainer();
        await configureEmail(container);
        const emails = ["a", "b", "c"].map((x) => `${x}@example.com`);
        for (const email of emails) await alert({ variant_id: variantId, email });
        const [b] = await demand.listStockAlerts({ email: "b@example.com" });
        const list = demand.listStockAlerts.bind(demand);
        let thrown = false;
        jest.spyOn(demand, "listStockAlerts").mockImplementation(async (filters, config) => {
          if (!thrown && (filters as { id?: string } | undefined)?.id === b!.id) {
            thrown = true;
            throw new Error("database hiccup");
          }
          return list(filters, config);
        });

        await restock(5);
        expect(
          await statuses(
            (s) => s["a@example.com"] === "notified" && s["c@example.com"] === "notified",
          ),
        ).toEqual({
          "a@example.com": "notified",
          "b@example.com": "sending", // claimed, its email never queued
          "c@example.com": "notified",
        });
        expect(thrown).toBe(true);

        await sweepStockAlerts(container); // within 30 minutes: left alone
        expect((await demand.retrieveStockAlert(b!.id)).status).toBe("sending");

        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await pg.raw(
          "update stock_alert set updated_at = now() - interval '31 minutes' where status = 'sending'",
        );
        await sweepStockAlerts(container); // back in the queue, then handed over again
        expect(await statuses(noneSending)).toEqual(
          Object.fromEntries(emails.map((e) => [e, "notified"])),
        );
        expect(brevo.sent.map((m) => m.to)).toEqual([
          "a@example.com",
          "c@example.com",
          "b@example.com",
        ]);
      });

      it("sweep: a stale sending alert whose email is queued is not sent twice (issue 857)", async () => {
        const container = getContainer();
        await configureEmail(container);
        brevo.down = true;
        await alert({ variant_id: variantId, email: "one@example.com" });
        await restock(5);
        await notifications("failure"); // queued, waiting for a retry

        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await pg.raw("update stock_alert set updated_at = now() - interval '31 minutes'");
        brevo.down = false;
        await sweepStockAlerts(container);
        expect(await statuses()).toEqual({ "one@example.com": "sending" }); // not re-queued
        await retryFailedEmails(container, inMinutes(40));
        expect(await statuses()).toEqual({ "one@example.com": "notified" });
        expect(brevo.sent).toHaveLength(1);
      });

      it("store: a customer lists and cancels only their own alerts and requests (issue 925)", async () => {
        const signInWord = ["own", "demand", "925"].join("-");
        const signUp = async (phone: string) => {
          const { data } = await api.post("/auth/customer/phonepass/register", {
            phone,
            password: signInWord,
          });
          await api.post(
            "/store/customers",
            { email: `${phone}@example.test` },
            { headers: { ...store, authorization: `Bearer ${data.token as string}` } },
          );
          const login = await api.post("/auth/customer/phonepass", {
            identifier: phone,
            password: signInWord,
          });
          return { ...store, authorization: `Bearer ${login.data.token as string}` };
        };
        const owner = await signUp("01711000001");
        const stranger = await signUp("01711000002");
        const as = (headers: object) => ({ headers, ...ok });

        // The owner signs up signed in (the alert goes to the account's email, issue 1718); a guest uses the stranger's account email.
        const body = { variant_id: variantId, email: "owner@example.com", phone: "01711000001" };
        expect((await api.post("/store/demand/alerts", body, as(owner))).status).toBe(201);
        expect(
          (await alert({ variant_id: variantId, email: "01711000002@example.test" })).status,
        ).toBe(201);
        const ask = { variant_id: variantId, quantity: 10, name: "Rahim", phone: "01711000001" };
        expect(
          (await api.post("/store/demand/requests", { ...ask, note: "bulk" }, as(owner))).status,
        ).toBe(201);
        expect((await request(ask)).status).toBe(201); // guest

        // Signed out: nothing.
        expect((await api.get("/store/demand/alerts", as(store))).status).toBe(401);
        expect((await api.get("/store/demand/requests", as(store))).status).toBe(401);
        expect((await api.delete("/store/demand/alerts/salert_x", as(store))).status).toBe(401);

        const mine = await api.get("/store/demand/alerts", as(owner));
        expect(mine.status).toBe(200);
        expect(mine.data.alerts).toHaveLength(1);
        const own = mine.data.alerts[0];
        expect(own).toEqual({
          id: expect.any(String),
          variant_id: variantId,
          product_id: productId,
          status: "active",
          created_at: expect.any(String),
          notified_at: null,
          product: { title: "Dome camera 4MP", handle: expect.any(String), thumbnail: null },
        });
        // A guest alert with the stranger's email is not the stranger's (emails are unverified).
        expect((await api.get("/store/demand/alerts", as(stranger))).data.alerts).toEqual([]);

        const requests = await api.get("/store/demand/requests", as(owner));
        expect(requests.data.requests).toEqual([
          {
            id: expect.any(String),
            product_id: productId,
            product_text: null,
            quantity: 10,
            status: "open",
            created_at: expect.any(String),
            product: { title: "Dome camera 4MP", handle: expect.any(String), thumbnail: null },
            quotation: null, // no staff quotation answers it yet (#607)
          },
        ]);
        expect((await api.get("/store/demand/requests", as(stranger))).data.requests).toEqual([]);

        // Someone else's alert, a guest's alert and an unknown id all answer 404; nothing changes.
        const guest = (await demand.listStockAlerts({ email: "01711000002@example.test" }))[0]!;
        for (const id of [own.id, guest.id, "salert_unknown"]) {
          expect((await api.delete(`/store/demand/alerts/${id}`, as(stranger))).status).toBe(404);
        }
        expect(await statuses()).toEqual({
          "01711000001@example.test": "active",
          "01711000002@example.test": "active",
        });

        const cancelled = await api.delete(`/store/demand/alerts/${own.id}`, as(owner));
        expect(cancelled.status).toBe(200);
        expect(cancelled.data).toEqual({ id: own.id, object: "stock_alert", deleted: true });
        expect((await statuses())["01711000001@example.test"]).toBe("cancelled");
        expect((await api.get("/store/demand/alerts", as(owner))).data.alerts).toEqual([]);
        // Cancelling twice: it is no longer waiting.
        expect((await api.delete(`/store/demand/alerts/${own.id}`, as(owner))).status).toBe(404);

        // An alert the back-in-stock job has claimed is not cancelled under it.
        expect((await api.post("/store/demand/alerts", body, as(owner))).status).toBe(201);
        const [again] = (await api.get("/store/demand/alerts", as(owner))).data.alerts;
        await demand.updateStockAlerts({ id: again.id, status: "sending" });
        expect((await api.delete(`/store/demand/alerts/${again.id}`, as(owner))).status).toBe(404);
        expect((await statuses())["01711000001@example.test"]).toBe("sending");

        // Issue 1095: the stranger signs up with the email a guest already waits with. They get a
        // row of their own (the guest row is not attached to their account), and a second
        // sign-up keeps that one row.
        const dup = { variant_id: variantId, email: "01711000002@example.test" };
        expect((await api.post("/store/demand/alerts", dup, as(stranger))).status).toBe(201);
        expect((await api.post("/store/demand/alerts", dup, as(stranger))).status).toBe(201);
        const strangers = (await api.get("/store/demand/alerts", as(stranger))).data.alerts;
        expect(strangers).toHaveLength(1);
        expect(strangers[0]).toMatchObject({ variant_id: variantId, status: "active" });
      });

      it("store: after re-arm and sending (issue 857), the dashboard panel's list and cancels stay the customer's own (issue 789)", async () => {
        const container = getContainer();
        const signInWord = ["panel", "789", "alerts"].join("-");
        const signUp = async (phone: string) => {
          const { data } = await api.post("/auth/customer/phonepass/register", {
            phone,
            password: signInWord,
          });
          await api.post(
            "/store/customers",
            { email: `${phone}@example.test` },
            { headers: { ...store, authorization: `Bearer ${data.token as string}` } },
          );
          const login = await api.post("/auth/customer/phonepass", {
            identifier: phone,
            password: signInWord,
          });
          const headers = { ...store, authorization: `Bearer ${login.data.token as string}` };
          const me = await api.get("/store/customers/me", { headers, ...ok });
          return { headers, id: me.data.customer.id as string };
        };
        const owner = await signUp("01711000011");
        const stranger = await signUp("01711000012");
        const as = (headers: object) => ({ headers, ...ok });
        const body = { variant_id: variantId, email: "panel@example.com", phone: "01711000011" };
        expect((await api.post("/store/demand/alerts", body, as(owner.headers))).status).toBe(201);
        const [stock] = (await api.get("/store/demand/alerts", as(owner.headers))).data.alerts;

        // Answered, then re-armed by staff: it waits again and is the owner's to cancel.
        await demand.updateStockAlerts({
          id: stock.id,
          status: "notified",
          notified_at: new Date(),
        });
        const sales = await staffUser(container, "sales_showroom");
        expect(
          (
            await api.post(
              `/admin/demand/alerts/${stock.id}`,
              { status: "active" },
              { headers: sales.headers, ...ok },
            )
          ).status,
        ).toBe(200);
        const listed = await api.get("/store/demand/alerts", as(owner.headers));
        expect(listed.data.alerts).toEqual([
          expect.objectContaining({ id: stock.id, status: "active", notified_at: null }),
        ]);
        // No contact details or account ids in what the panel reads.
        for (const row of listed.data.alerts) {
          expect(Object.keys(row).sort()).toEqual([
            "created_at",
            "id",
            "notified_at",
            "product",
            "product_id",
            "status",
            "variant_id",
          ]);
        }
        expect(JSON.stringify(listed.data)).not.toMatch(/panel@example\.com|01711000011|cus_/);

        // A price alert of the owner's: listed with its target; the stranger cannot cancel it.
        const [price] = await demand.createPriceAlerts([
          {
            variant_id: variantId,
            product_id: productId,
            customer_id: owner.id,
            email: "panel@example.com",
            target_amount: 1000,
          },
        ]);
        const withPrice = await api.get("/store/demand/alerts", as(owner.headers));
        expect(withPrice.data.price_alerts).toEqual([
          expect.objectContaining({ id: price!.id, status: "active", target_amount: 1000 }),
        ]);
        expect(
          (await api.delete(`/store/demand/price-alerts/${price!.id}`, as(stranger.headers)))
            .status,
        ).toBe(404);
        expect(
          (await api.delete(`/store/demand/alerts/${stock.id}`, as(stranger.headers))).status,
        ).toBe(404);
        expect((await api.get("/store/demand/alerts", as(stranger.headers))).data).toEqual({
          alerts: [],
          price_alerts: [],
        });

        // The owner cancels both from the panel.
        expect(
          (await api.delete(`/store/demand/alerts/${stock.id}`, as(owner.headers))).status,
        ).toBe(200);
        expect(
          (await api.delete(`/store/demand/price-alerts/${price!.id}`, as(owner.headers))).status,
        ).toBe(200);
        expect((await api.get("/store/demand/alerts", as(owner.headers))).data).toEqual({
          alerts: [],
          price_alerts: [],
        });
      });
    });
  },
});
