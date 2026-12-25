import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { retryFailedEmails, sweepPriceAlerts } from "../../src/jobs/retry-failed-emails";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import demandPriceDropEmail from "../../src/subscribers/demand-price-drop-email";
import { PRICE_DROPPED } from "../../src/workflows/demand/price-alerts";
import { loadAllClients } from "../helpers/clients";
import { confirmEmail } from "../helpers/email-confirmation";
import { configureEmail, mockBrevo } from "../helpers/email";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("price alerts (issue 905)", () => {
      let store: Record<string, string>;
      let demand: DemandModuleService;
      let productId: string;
      let variantId: string;
      let draftVariantId: string;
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
        const product = (title: string, status: ProductStatus) => ({
          title,
          status,
          sales_channels: [{ id: seeded.salesChannelId }],
          options: [{ title: "Default", values: ["Default"] }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: false,
              prices: [{ currency_code: "bdt", amount: 2850 }],
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("Dome camera 2MP", ProductStatus.PUBLISHED),
              product("Draft camera", ProductStatus.DRAFT),
            ],
          },
        });
        productId = result[0]!.id;
        variantId = result[0]!.variants[0]!.id;
        draftVariantId = result[1]!.variants[0]!.id;
      });

      const alert = (body: object, headers: object = store) =>
        api.post("/store/demand/price-alerts", body, { headers, ...ok });

      /** A staff price edit, then wait until no alert is `sending` (the email is sent after). */
      async function setPrice(amount: number) {
        const owner = await staffUser(getContainer(), "owner");
        const res = await api.post(
          `/admin/products/${productId}/variants/${variantId}`,
          { prices: [{ currency_code: "bdt", amount }] },
          { headers: owner.headers, ...ok },
        );
        expect(res.status).toBe(200);
      }
      const statuses = async () =>
        Object.fromEntries((await demand.listPriceAlerts({})).map((a) => [a.email, a.status]));
      async function waitFor(expected: Record<string, string>) {
        for (let i = 0; i < 100; i++) {
          if (JSON.stringify(await statuses()) === JSON.stringify(expected)) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        expect(await statuses()).toEqual(expected);
      }

      it("sign-up: 201 with no PII; validation; the target must be below the price; honeypot", async () => {
        const res = await alert({
          variant_id: variantId,
          email: " A@Example.com ",
          target_amount: 2700,
        });
        expect(res.status).toBe(201);
        expect(res.data).toEqual({ ok: true });
        const [row] = await demand.listPriceAlerts({});
        expect(row).toMatchObject({
          variant_id: variantId,
          product_id: productId,
          customer_id: null,
          email: "a@example.com",
          target_amount: 2700,
          locale: "en",
          status: "active",
        });

        // A guest sign-up never changes a waiting alert (anyone can type that email: security
        // review L5): another price is a second alert, the same price again changes nothing.
        const again = await alert({
          variant_id: variantId,
          email: "a@example.com",
          target_amount: 2600,
          locale: "bn",
        });
        expect(again.status).toBe(201);
        expect(
          (await alert({ variant_id: variantId, email: "a@example.com", target_amount: 2600 }))
            .status,
        ).toBe(201);
        const rows = await demand.listPriceAlerts({}, { order: { created_at: "ASC" } });
        expect(rows.map((r) => [r.target_amount, r.locale, r.status])).toEqual([
          [2700, "en", "active"],
          [2600, "bn", "active"],
        ]);

        for (const body of [
          { variant_id: variantId, email: "a@example.com" },
          { variant_id: variantId, email: "nope", target_amount: 2000 },
          { variant_id: variantId, email: "a@example.com", target_amount: 0 },
          { variant_id: variantId, email: "a@example.com", target_amount: 2000.5 },
          { variant_id: variantId, email: "a@example.com", target_amount: 2850 }, // not below
          { variant_id: variantId, email: "a@example.com", target_amount: 2000, phone: "017" },
        ]) {
          expect((await alert(body)).status).toBe(400);
        }
        for (const id of [draftVariantId, "variant_missing"]) {
          expect(
            (await alert({ variant_id: id, email: "a@example.com", target_amount: 2000 })).status,
          ).toBe(404);
        }
        expect((await api.post("/store/demand/price-alerts", {}, ok)).status).toBe(400); // no key

        // A bot that fills the hidden field gets the same answer and nothing is stored.
        const bot = await alert({
          variant_id: variantId,
          email: "bot@example.com",
          target_amount: 2000,
          website: "http://spam.example",
        });
        expect(bot.status).toBe(201);
        expect(await demand.listPriceAlerts({ email: "bot@example.com" })).toHaveLength(0);
      });

      it("refused while the shop has alerts turned off; rate limited per email", async () => {
        const body = { variant_id: variantId, email: "a@example.com", target_amount: 2700 };
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const row = await settings.createShopSettings({
          key: "demand",
          value: { notify_me: false, product_requests: true },
        });
        expect((await alert(body)).status).toBe(400);
        await settings.updateShopSettings({
          id: row.id,
          value: { notify_me: true, product_requests: true },
        });
        // Ten tries per email in ten minutes, the refused one included.
        for (let i = 0; i < 9; i++) expect((await alert(body)).status).toBe(201);
        expect((await alert(body)).status).toBe(429);
      });

      it("a price at or below the target sends one email in the alert's language; then the alert is done", async () => {
        const container = getContainer();
        await configureEmail(container);
        await alert({ variant_id: variantId, email: "low@example.com", target_amount: 2500 });
        await alert({
          variant_id: variantId,
          email: "bn@example.com",
          target_amount: 2700,
          locale: "bn",
        });
        await alert({ variant_id: variantId, email: "en@example.com", target_amount: 2750 });

        await setPrice(2800); // a drop, but above every target
        await new Promise((r) => setTimeout(r, 800));
        expect(brevo.sent).toHaveLength(0);

        await setPrice(2700);
        await waitFor({
          "low@example.com": "active",
          "bn@example.com": "notified",
          "en@example.com": "notified",
        });
        expect(brevo.sent.map((m) => m.to).sort()).toEqual(["bn@example.com", "en@example.com"]);
        const en = brevo.sent.find((m) => m.to === "en@example.com")!;
        expect(en.subject).toBe("Price drop: Dome camera 2MP");
        expect(en.text).toContain("Price: ৳2,700");
        expect(en.text).toContain("Alert price: ৳2,750");
        expect(en.text).toContain("https://shop.example.test/");
        expect(en.text).toContain("We won't send another email for this alert");
        const bn = brevo.sent.find((m) => m.to === "bn@example.com")!;
        expect(bn.subject).toBe("দাম কমেছে: Dome camera 2MP");
        expect(bn.text).toContain("https://shop.example.test/bn/");
        const [notified] = await demand.listPriceAlerts({ email: "en@example.com" });
        expect(notified!.notified_at).toBeTruthy();

        // The price falls further: the answered alerts stay quiet, the waiting one fires.
        await setPrice(2400);
        await waitFor({
          "low@example.com": "notified",
          "bn@example.com": "notified",
          "en@example.com": "notified",
        });
        expect(brevo.sent).toHaveLength(3);
      });

      it("Notify me off (#1430): a price drop sends nothing and the alert waits; on again it is sent", async () => {
        const container = getContainer();
        await configureEmail(container);
        await alert({ variant_id: variantId, email: "off@example.com", target_amount: 2700 });
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const row = await settings.createShopSettings({
          key: "demand",
          value: { notify_me: false, product_requests: true },
        });

        await setPrice(2600);
        await sweepPriceAlerts(container); // the scheduled job does not send either
        await new Promise((r) => setTimeout(r, 800));
        expect(await statuses()).toEqual({ "off@example.com": "active" }); // kept
        expect(brevo.sent).toHaveLength(0);

        await settings.updateShopSettings({
          id: row.id,
          value: { notify_me: true, product_requests: true },
        });
        await sweepPriceAlerts(container);
        await waitFor({ "off@example.com": "notified" });
        expect(brevo.sent).toHaveLength(1);
      });

      it("without the email connector the alert waits; Brevo down: retried, then failed", async () => {
        const container = getContainer();
        await alert({ variant_id: variantId, email: "wait@example.com", target_amount: 2700 });
        await setPrice(2600);
        await new Promise((r) => setTimeout(r, 800));
        expect(await statuses()).toEqual({ "wait@example.com": "active" });

        // The retry job hands it over once the connector is configured.
        await configureEmail(container);
        brevo.down = true;
        await sweepPriceAlerts(container);
        await new Promise((r) => setTimeout(r, 800));
        expect(await statuses()).toEqual({ "wait@example.com": "sending" });
        const retryIn = (min: number) =>
          retryFailedEmails(container, new Date(Date.now() + min * 60_000));
        for (const min of [10, 30, 60, 240, 719]) await retryIn(min);
        expect(await statuses()).toEqual({ "wait@example.com": "sending" });
        await retryIn(720);
        expect(await statuses()).toEqual({ "wait@example.com": "failed" });
        expect(brevo.sent).toHaveLength(0);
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

      it("an account's alert goes only to its confirmed address: it waits, then a sweep sends it (issue 1588)", async () => {
        const container = getContainer();
        await configureEmail(container);
        const me = await member("01711158811", "mine@example.test");
        const body = { variant_id: variantId, target_amount: 2700 };
        expect((await alert({ ...body, email: "mine@example.test" }, me)).status).toBe(201);
        expect((await alert({ ...body, email: "guest@example.com" })).status).toBe(201);

        await setPrice(2700);
        await waitFor({ "mine@example.test": "active", "guest@example.com": "notified" });
        expect(brevo.sent.map((m) => m.to)).toEqual(["guest@example.com"]);

        // Confirmed: the next sweep (the scheduled job) sends the alert that waited.
        await confirmEmail(container, "mine@example.test");
        await sweepPriceAlerts(container);
        await waitFor({ "mine@example.test": "notified", "guest@example.com": "notified" });
        expect(brevo.sent.map((m) => m.to)).toEqual(["guest@example.com", "mine@example.test"]);

        // A signed-in customer who types another address: it goes to the account's (issue 1718).
        const other = await member("01711158812", "other@example.test");
        await confirmEmail(container, "other@example.test");
        brevo.sent.length = 0;
        const typed = { variant_id: variantId, email: "typed@example.com", target_amount: 2650 };
        expect((await alert(typed, other)).status).toBe(201);
        await setPrice(2600);
        await waitFor({
          "mine@example.test": "notified",
          "guest@example.com": "notified",
          "other@example.test": "notified",
        });
        expect(brevo.sent.map((m) => m.to)).toEqual(["other@example.test"]);
      });

      it("an address changed after the hand-over: the alert and the guest alert claimed with it wait again (issue 1588)", async () => {
        const container = getContainer();
        await configureEmail(container);
        await member("01711158851", "mine@example.test");
        const customerId = await confirmEmail(container, "mine@example.test");
        // Both claimed for one email: the account's alert is the older one, so the event names it.
        const claimed = {
          variant_id: variantId,
          product_id: productId,
          email: "typed@example.com",
          target_amount: 2850,
          status: "sending" as const,
        };
        const own = await demand.createPriceAlerts({ ...claimed, customer_id: customerId });
        const guest = await demand.createPriceAlerts(claimed);
        const byId = async () =>
          Object.fromEntries((await demand.listPriceAlerts({})).map((a) => [a.id, a.status]));
        const handOver = () =>
          demandPriceDropEmail({
            event: { name: PRICE_DROPPED, data: { id: own.id } },
            container,
          } as unknown as Parameters<typeof demandPriceDropEmail>[0]);

        await handOver();
        expect(await byId()).toEqual({ [own.id]: "active", [guest.id]: "active" });
        await handOver(); // the same event again finds nothing to send
        expect(brevo.sent).toHaveLength(0);

        // The sweeps send both once: the account's alert takes over the account's email (#1718).
        await sweepPriceAlerts(container);
        for (let i = 0; i < 100 && brevo.sent.length < 2; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        await sweepPriceAlerts(container);
        await new Promise((r) => setTimeout(r, 500));
        expect(await byId()).toEqual({ [own.id]: "notified", [guest.id]: "notified" });
        expect(brevo.sent.map((m) => m.to).sort()).toEqual([
          "mine@example.test",
          "typed@example.com",
        ]);
      });

      it("a customer's alert goes to the account's email, whatever was typed; a guest's is never changed (issue 1718)", async () => {
        const container = getContainer();
        await configureEmail(container);
        const first = await member("01711158841", "first@example.test");
        const second = await member("01711158842", "second@example.test");
        await confirmEmail(container, "first@example.test");
        await confirmEmail(container, "second@example.test");
        const body = { variant_id: variantId, target_amount: 2700 };
        for (const [email, headers] of [
          ["typed1@example.com", first],
          ["typed1@example.com", store],
          ["first@example.test", first],
          ["second@example.test", second],
          ["typed2@example.com", second],
        ] as const) {
          expect((await alert({ ...body, email }, headers)).status).toBe(201);
        }
        const rows = await demand.listPriceAlerts({});
        expect(rows.map((r) => [r.email, !!r.customer_id]).sort()).toEqual([
          ["first@example.test", true],
          ["second@example.test", true],
          ["typed1@example.com", false],
        ]);

        await setPrice(2700);
        for (let i = 0; i < 100 && brevo.sent.length < 3; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        await new Promise((r) => setTimeout(r, 500));
        expect(brevo.sent.map((m) => m.to).sort()).toEqual([
          "first@example.test",
          "second@example.test",
          "typed1@example.com",
        ]);
      });

      it("a customer lists and cancels only their own price alerts; a guest alert is never theirs", async () => {
        const signInWord = ["own", "price", "905"].join("-");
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
        const owner = await signUp("01711000011");
        const stranger = await signUp("01711000012");
        const as = (headers: object) => ({ headers, ...ok });
        const body = { variant_id: variantId, target_amount: 2700 };

        expect((await alert({ ...body, email: "mine@example.test" }, owner)).status).toBe(201);
        // A guest uses the stranger's account email: it is not the stranger's alert.
        expect((await alert({ ...body, email: "01711000012@example.test" })).status).toBe(201);
        // The same customer asks again: still one alert, with the new target.
        await alert({ ...body, email: "mine@example.test", target_amount: 2650 }, owner);

        expect((await api.delete("/store/demand/price-alerts/palert_x", as(store))).status).toBe(
          401,
        );
        const mine = await api.get("/store/demand/alerts", as(owner));
        expect(mine.status).toBe(200);
        expect(mine.data.alerts).toEqual([]);
        expect(mine.data.price_alerts).toEqual([
          {
            id: expect.any(String),
            variant_id: variantId,
            product_id: productId,
            status: "active",
            target_amount: 2650,
            created_at: expect.any(String),
            notified_at: null,
            product: { title: "Dome camera 2MP", handle: expect.any(String), thumbnail: null },
          },
        ]);
        expect((await api.get("/store/demand/alerts", as(stranger))).data.price_alerts).toEqual([]);

        const id = mine.data.price_alerts[0].id as string;
        const [guest] = await demand.listPriceAlerts({ customer_id: null });
        for (const [who, target] of [
          [stranger, id],
          [owner, guest!.id],
          [owner, "palert_missing"],
        ] as const) {
          expect((await api.delete(`/store/demand/price-alerts/${target}`, as(who))).status).toBe(
            404,
          );
        }
        const gone = await api.delete(`/store/demand/price-alerts/${id}`, as(owner));
        expect(gone.status).toBe(200);
        expect(gone.data).toEqual({ id, object: "price_alert", deleted: true });
        expect((await api.get("/store/demand/alerts", as(owner))).data.price_alerts).toEqual([]);
        expect((await api.delete(`/store/demand/price-alerts/${id}`, as(owner))).status).toBe(404);
      });
    });
  },
});
