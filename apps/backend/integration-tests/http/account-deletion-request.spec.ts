import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { removeCustomerAccountWorkflow } from "@medusajs/medusa/core-flows";
import { requestDeletion } from "../../src/lib/account-deletion-request";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import GoogleAuthService from "../../src/modules/auth-google/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { CUSTOMER_PASSWORD, newCustomer } from "../helpers/customer";
import { configureEmail, mockBrevo } from "../helpers/email";
import { confirmEmail } from "../helpers/email-confirmation";
import { eraseCustomer } from "../helpers/erase";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// "Delete my account" as a request (issue 223): the customer asks, the Owner erases or closes.
// Brevo and Google are mocked. Test data only.

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PATH = "/store/customers/me/deletion-request";
const STAFF_INBOX = "orders-desk@example.test";

// The Google provider is on, as in google-sign-in.spec.ts (read when the config loads).
const ENV = {
  GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-secret",
  STOREFRONT_URL: "https://shop.example.test",
};
const previousEnv = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
Object.assign(process.env, ENV);
afterAll(() => {
  for (const [k, v] of Object.entries(previousEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("account deletion request (issue 223)", () => {
      let container: MedusaContainer;
      let store: Record<string, string>;
      let location: string;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      let brevo: ReturnType<typeof mockBrevo>;

      type Shopper = { id: string; headers: Record<string, string> };

      const rows = async (sql: string, bindings: string[] = []) =>
        (
          (await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(sql, bindings)) as {
            rows: Record<string, unknown>[];
          }
        ).rows;
      const requests = () => rows(`select * from account_deletion_request`);
      const audit = (action: string) =>
        container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE).listAuditEntries({ action });

      const ask = (who: Shopper, body: object = { current_password: CUSTOMER_PASSWORD }) =>
        api.post(PATH, body, { headers: who.headers, ...ok });
      const read = async (who: Shopper) =>
        (await api.get(PATH, { headers: who.headers, ...ok })).data.deletion_request;
      const withdraw = (who: Shopper) => api.delete(PATH, { headers: who.headers, ...ok });

      const pointsOf = async (id: string) =>
        (await api.get(`/admin/customers/${id}/open-points`, { headers: owner.headers, ...ok }))
          .data.open_points;
      const erase = (id: string, body: object = {}) => eraseCustomer(api, id, owner.headers, body);
      /** A new account whose email is confirmed: only that one gets emails about a request. */
      const shopper = async (email: string) => {
        const who = await newCustomer(api, store, email);
        await confirmEmail(container, who);
        return who;
      };
      /** The answer to a request does not wait for its emails. */
      const emailed = async (count: number) => {
        for (let i = 0; i < 100 && emails().length < count; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        expect(emails()).toHaveLength(count);
      };
      /** Without the "Confirm your email address" one that every new account gets. */
      const emails = () => brevo.sent.filter((m) => !m.subject.startsWith("Confirm your email"));
      const emailOf = async (id: string) =>
        (await rows(`select email from customer where id = ?`, [id]))[0]!.email;

      beforeEach(async () => {
        resetRateLimits();
        container = getContainer();
        await seedRoles(container);
        const seeded = await seedStore(container, client!);
        await seedSettings(container, client!);
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const [row] = await settings.listShopSettings({ key: "order_alerts" });
        const value = { emails: [STAFF_INBOX] };
        if (row) await settings.updateShopSettings({ id: row.id, value });
        else await settings.createShopSettings({ key: "order_alerts", value });
        await configureEmail(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        location = seeded.locationIds[0]!;
        owner = await staffUser(container, "owner");
        brevo = mockBrevo();
      });
      afterEach(() => jest.restoreAllMocks());

      it("asks with the password, once; the customer and staff are told; nothing is deleted", async () => {
        const rahim = await shopper("rahim@example.test");
        const other = await newCustomer(api, store, "other@example.test");
        expect((await api.get(PATH, { headers: store, ...ok })).status).toBe(401);
        expect((await ask({ id: "", headers: store })).status).toBe(401);
        expect(await read(rahim)).toBeNull();

        const wrong = await ask(rahim, { current_password: ["not", "it", "9"].join("-") });
        expect([wrong.status, wrong.data.code]).toEqual([401, "wrong_password"]);
        expect((await ask(rahim, {})).status).toBe(400);
        expect(await requests()).toHaveLength(0);
        expect(emails()).toHaveLength(0);

        const made = await ask(rahim, { current_password: CUSTOMER_PASSWORD, locale: "bn" });
        expect(made.status).toBe(201);
        expect(made.data).toEqual({ deletion_request: { created_at: expect.any(String) } });
        expect(await read(rahim)).toEqual(made.data.deletion_request);
        expect(await read(other)).toBeNull();
        expect(await requests()).toEqual([
          expect.objectContaining({ customer_id: rahim.id, locale: "bn", deleted_at: null }),
        ]);

        await emailed(2);
        const [toCustomer, toStaff] = emails();
        expect(toCustomer).toMatchObject({ to: "rahim@example.test" });
        expect(toCustomer!.subject).toContain("মুছে ফেলার অনুরোধ");
        expect(toStaff!.to).toBe(STAFF_INBOX);
        expect(toStaff!.html).toContain(
          `https://admin.shop.example.test/app/customers/${rahim.id}`,
        );
        expect(JSON.stringify(toStaff)).not.toMatch(/rahim|0171/);
        // No address is stored for these emails.
        expect(
          await rows(`select id from notification where "to" in (?, ?)`, [
            "rahim@example.test",
            STAFF_INBOX,
          ]),
        ).toHaveLength(0);

        const again = await ask(rahim);
        expect([again.status, again.data]).toEqual([200, made.data]);
        expect(emails()).toHaveLength(2);
        expect(await emailOf(rahim.id)).toBe("rahim@example.test");

        const entries = await audit("customer.deletion_request");
        expect(entries).toEqual([
          expect.objectContaining({
            entity_id: rahim.id,
            actor_role: "customer",
            actor_user_id: null,
            ip: null,
            user_agent: null,
            before: null,
            after: null,
          }),
        ]);
      });

      it("two requests at the same time make one row and one email each", async () => {
        const rahim = await shopper("rahim@example.test");
        const both = await Promise.all([ask(rahim), ask(rahim)]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
        expect(await requests()).toHaveLength(1);
        await emailed(2);
        expect(await audit("customer.deletion_request")).toHaveLength(1);
      });

      it("withdraws, may ask again, at most three new requests a day", async () => {
        const rahim = await newCustomer(api, store, "rahim@example.test");
        for (let i = 0; i < 3; i++) {
          expect((await ask(rahim)).status).toBe(201);
          const gone = await withdraw(rahim);
          expect([gone.status, gone.data]).toEqual([200, { deletion_request: null }]);
        }
        expect((await ask(rahim)).status).toBe(429);
        // Nothing open: safe to repeat, and not logged again.
        expect((await withdraw(rahim)).status).toBe(200);
        expect(await requests()).toHaveLength(0);
        const entries = await audit("customer.deletion_request.withdraw");
        expect(entries).toHaveLength(3);
        expect(entries[0]).toMatchObject({ entity_id: rahim.id, ip: null, user_agent: null });
      });

      it("an email that cannot be sent does not lose the request", async () => {
        const rahim = await newCustomer(api, store, "rahim@example.test");
        brevo.down = true;
        expect((await ask(rahim)).status).toBe(201);
        expect(await requests()).toHaveLength(1);
      });

      it("an account without a password confirms with its own Google login", async () => {
        const Base = Object.getPrototypeOf(GoogleAuthService.prototype) as object;
        const googleAnswers = (sub: string | null) =>
          jest.spyOn(Base as never, "validateCallback" as never).mockResolvedValue(
            (sub
              ? {
                  success: true,
                  authIdentity: { id: "ignored" },
                  providerData: {
                    claims: { sub, email: `${sub}@example.test`, email_verified: true },
                  },
                }
              : { success: false, error: "No state provided" }) as never,
          );
        const google = async (sub: string): Promise<Shopper> => {
          const customer = await container
            .resolve(Modules.CUSTOMER)
            .createCustomers({ email: `${sub}@example.test`, has_account: true });
          const [identity] = await container.resolve(Modules.AUTH).createAuthIdentities([
            {
              app_metadata: { customer_id: customer.id },
              provider_identities: [{ provider: "google", entity_id: sub, user_metadata: {} }],
            },
          ]);
          const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
          const token = generateJwtToken(
            {
              actor_id: customer.id,
              actor_type: "customer",
              auth_identity_id: identity!.id,
              app_metadata: { customer_id: customer.id },
            },
            { secret: http.jwtSecret, expiresIn: "1h" },
          );
          return { id: customer.id, headers: { ...store, authorization: `Bearer ${token}` } };
        };
        const body = { google: { code: "c", state: "s" } };
        const karim = await google("karim");
        await google("salma");

        const password = await ask(karim);
        expect([password.status, password.data.code]).toEqual([409, "no_password"]);
        googleAnswers(null);
        expect((await ask(karim, body)).status).toBe(401);
        googleAnswers("salma");
        const wrong = await ask(karim, body);
        expect([wrong.status, wrong.data.code]).toEqual([403, "wrong_google"]);
        expect(await requests()).toHaveLength(0);
        // Another Google account: a login made by this check does not stay, one from before does.
        const logins = async (sub: string) =>
          (await rows(`select id from provider_identity where entity_id = ?`, [sub])).length;
        await container
          .resolve(Modules.AUTH)
          .createAuthIdentities([
            { provider_identities: [{ provider: "google", entity_id: "before" }] },
          ]);
        jest
          .spyOn(GoogleAuthService.prototype, "validateCallback")
          .mockImplementationOnce(async (_req, service) => ({
            success: true,
            authIdentity: await service.create({ entity_id: "new-one" }),
          }));
        expect((await ask(karim, body)).data.code).toBe("wrong_google");
        googleAnswers("before");
        expect((await ask(karim, body)).data.code).toBe("wrong_google");
        expect([await logins("new-one"), await logins("before")]).toEqual([0, 1]);
        expect([await logins("salma"), await logins("karim")]).toEqual([1, 1]);
        googleAnswers("karim");
        // The tries above used up this account's requests for now.
        expect((await ask(karim, body)).status).toBe(429);
        resetRateLimits();
        expect((await ask(karim, body)).status).toBe(201);

        // An account with a password uses that.
        const rahim = await newCustomer(api, store, "rahim@example.test");
        const both = await ask(rahim, body);
        expect([both.status, both.data.code]).toEqual([409, "password_required"]);
      });

      it("staff: the list needs demand and customer rights; only the Owner closes", async () => {
        const rahim = await newCustomer(api, store, "rahim@example.test");
        await ask(rahim);
        const list = (headers: object) =>
          api.get("/admin/demand/deletion-requests", { headers, ...ok });
        for (const role of ["content_seo", "warehouse_stock", "accounts"]) {
          expect([role, (await list((await staffUser(container, role)).headers)).status]).toEqual([
            role,
            403,
          ]);
        }
        const manager = await staffUser(container, "manager");
        const seen = await list(manager.headers);
        expect(seen.data).toMatchObject({
          count: 1,
          deletion_requests: [{ customer_id: rahim.id, email: "rahim@example.test" }],
        });
        const summary = await api.get(`/admin/customers/${rahim.id}/summary`, {
          headers: manager.headers,
        });
        expect(summary.data.summary.demand.deletion_requested_at).toEqual(expect.any(String));

        const path = `/admin/demand/deletion-requests/${seen.data.deletion_requests[0].id}`;
        expect((await api.delete(path, { headers: manager.headers, ...ok })).status).toBe(403);
        const points = `/admin/customers/${rahim.id}/open-points`;
        expect((await api.get(points, { headers: manager.headers, ...ok })).status).toBe(403);

        expect((await api.delete(path, { headers: owner.headers, ...ok })).status).toBe(200);
        expect((await api.delete(path, { headers: owner.headers, ...ok })).status).toBe(404);
        expect(await read(rahim)).toBeNull();
        expect(await emailOf(rahim.id)).toBe("rahim@example.test");
        expect(await audit("customer.deletion_request.close")).toEqual([
          expect.objectContaining({
            entity_id: rahim.id,
            actor_user_id: owner.user.id,
            actor_email: owner.user.email,
          }),
        ]);
        expect(await audit("demand.delete")).toHaveLength(0);
      });

      it("erase takes the request the Owner saw, and tells the customer after it", async () => {
        const rahim = await shopper("rahim@example.test");
        await ask(rahim);
        const first = (await pointsOf(rahim.id)).request;
        expect(first).toEqual({ id: expect.any(String), created_at: expect.any(String) });
        const kept = async () => {
          expect(await emailOf(rahim.id)).toBe("rahim@example.test");
          expect(await audit("customer.erase")).toHaveLength(0);
        };

        // An open request the Owner did not send along.
        const unsent = await erase(rahim.id);
        expect([unsent.status, unsent.data.message]).toEqual([
          409,
          expect.stringContaining("has asked for this meanwhile"),
        ]);
        await kept();
        expect(await requests()).toHaveLength(1);

        // Withdrawn, then asked again: the Owner's page is out of date.
        await withdraw(rahim);
        expect((await erase(rahim.id, { request_id: first.id })).status).toBe(409);
        await kept();
        await ask(rahim);
        const late = await erase(rahim.id, { request_id: first.id });
        expect([late.status, late.data.message]).toEqual([
          409,
          expect.stringContaining("withdrew the request, or it was closed"),
        ]);
        await kept();
        // Somebody else's request does not count.
        const other = await newCustomer(api, store, "other@example.test");
        await ask(other);
        // Received twice (rahim, and staff each time), and staff about the other account.
        await emailed(5);
        const theirs = (await pointsOf(other.id)).request;
        expect((await erase(rahim.id, { request_id: theirs.id })).status).toBe(409);
        await kept();
        expect(await requests()).toHaveLength(2);

        brevo.sent.length = 0;
        const { request } = await pointsOf(rahim.id);
        const done = await erase(rahim.id, { request_id: request.id });
        expect([done.status, done.data.done_email]).toEqual([200, "sent"]);
        expect(await emailOf(rahim.id)).toBeNull();
        expect(emails()).toHaveLength(1);
        expect(emails()[0]).toMatchObject({
          to: "rahim@example.test",
          subject: "Your account was deleted",
          text: expect.stringContaining("Did you also order or write to us without signing in?"),
        });
        expect((await requests()).map((r) => r.customer_id)).toEqual([other.id]);
        expect(await audit("customer.erase")).toEqual([
          expect.objectContaining({
            entity_id: rahim.id,
            actor_user_id: owner.user.id,
            actor_email: owner.user.email,
            before: null,
            after: null,
          }),
        ]);

        // Again: safe, and nobody is emailed.
        const twice = await erase(rahim.id);
        expect([twice.status, twice.data.done_email]).toEqual([200, null]);
        expect(emails()).toHaveLength(1);
      });

      it("says when the last email was not sent, or there was no address", async () => {
        const rahim = await shopper("rahim@example.test");
        const karim = await shopper("karim@example.test");
        await ask(rahim);
        await ask(karim);
        await emailed(4);
        await rows(`update customer set email = null where id = ?`, [karim.id]);
        // Without an address the Owner is told to note the mobile number first.
        expect((await pointsOf(rahim.id)).can_email).toBe(true);
        expect(await pointsOf(karim.id)).toMatchObject({
          can_email: false,
          email_unconfirmed: false,
        });
        const warn = jest.spyOn(container.resolve(ContainerRegistrationKeys.LOGGER), "warn");
        brevo.down = true;
        const failed = await erase(rahim.id, {
          request_id: (await pointsOf(rahim.id)).request.id,
        });
        expect([failed.status, failed.data.done_email]).toEqual([200, "failed"]);
        expect(await emailOf(rahim.id)).toBeNull();
        expect(warn).toHaveBeenCalled();
        expect(JSON.stringify(warn.mock.calls)).not.toContain("rahim@");
        const none = await erase(karim.id, { request_id: (await pointsOf(karim.id)).request.id });
        expect([none.status, none.data.done_email]).toEqual([200, "no_address"]);
      });

      it("an address that was never confirmed gets no email; the Owner sees it before and after", async () => {
        const rahim = await newCustomer(api, store, "rahim@example.test");
        expect((await ask(rahim)).status).toBe(201);
        await emailed(1);
        expect(emails()[0]!.to).toBe(STAFF_INBOX);
        const points = await pointsOf(rahim.id);
        expect(points).toMatchObject({ can_email: false, email_unconfirmed: true });
        const done = await erase(rahim.id, { request_id: points.request.id });
        expect([done.status, done.data.done_email]).toEqual([200, "not_confirmed"]);
        expect(emails()).toHaveLength(1);
      });

      it("a second Owner with the same request reads that the customer is already erased", async () => {
        const rahim = await newCustomer(api, store, "rahim@example.test");
        await ask(rahim);
        const { request } = await pointsOf(rahim.id);
        expect((await erase(rahim.id, { request_id: request.id })).status).toBe(200);
        const second = await erase(rahim.id, { request_id: request.id });
        expect([second.status, second.data.message]).toEqual([
          409,
          "This customer's personal data was already erased. Reload the page.",
        ]);
      });

      it("a request sent while the erase runs never stays behind", async () => {
        for (let i = 0; i < 5; i++) {
          const who = await newCustomer(api, store, `race${i}@example.test`);
          const [erased] = await Promise.all([
            erase(who.id),
            requestDeletion(container, who.id, "en"),
          ]);
          const open = (await requests()).filter((r) => r.customer_id === who.id);
          expect([erased.status, open.length]).toEqual(erased.status === 200 ? [200, 0] : [409, 1]);
          if (erased.status === 200) {
            expect(await requestDeletion(container, who.id, "en")).toBeNull();
          }
        }
      });

      it("open returns, warranties and amounts have to be confirmed; an open order refuses", async () => {
        const rahim = await newCustomer(api, store, "rahim@example.test");
        const placed = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: rahim.headers.authorization,
        });
        const id = placed.order.id;
        const number = placed.order.display_id;
        const admin = { headers: owner.headers, ...ok };
        expect(await pointsOf(rahim.id)).toMatchObject({ open_orders: [number], warranty: [] });
        expect((await erase(rahim.id, { open_points_seen: "x" })).status).toBe(400);

        const read = async () =>
          (await api.get(`/admin/orders/${id}?fields=id,total,*items,*fulfillments`, admin)).data
            .order;
        const order = await read();
        const items = [{ id: order.items[0].id, quantity: 1 }];
        await container
          .resolve(Modules.PRODUCT)
          .updateProducts(order.items[0].product_id, { metadata: { warranty: 12 } });
        const made = await api.post(
          `/admin/orders/${id}/fulfillments`,
          { items, location_id: location },
          admin,
        );
        expect([made.status, made.data.message]).toEqual([200, undefined]);
        const base = `/admin/orders/${id}/fulfillments/${(await read()).fulfillments[0].id}`;
        await api.post(
          `${base}/shipments`,
          { items, labels: [{ tracking_number: "D-1", tracking_url: "", label_url: "" }] },
          admin,
        );
        expect((await api.post(`${base}/mark-as-delivered`, {}, admin)).status).toBe(200);
        expect((await api.post("/admin/returns", { order_id: id }, admin)).status).toBe(200);
        // The same person's guest record, with the mobile in another form.
        const { phone } = (await rows(`select phone from customer where id = ?`, [rahim.id]))[0]!;
        const guest = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: "guest@example.test", phone: `+88${phone as string}` });
        // And one that was deleted from the list before (issue 2010).
        const gone = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: "RAHIM@example.test" });
        await container.resolve(Modules.CUSTOMER).softDeleteCustomers([gone.id]);

        const points = await pointsOf(rahim.id);
        const paid = await rows(
          `select coalesce((totals->>'paid_total')::numeric, 0)::int as paid
             from order_summary where order_id = ? order by version desc limit 1`,
          [id],
        );
        const due = order.total - Number(paid[0]!.paid);
        expect(due).toBeGreaterThan(0);
        expect(points).toMatchObject({
          request: null,
          open_orders: [],
          open_returns: [number],
          unpaid: [{ order: number, amount: due }],
          owed: [],
          warranty: [{ order: number, title: order.items[0].title }],
          other_records: [
            { id: guest.id, has_account: false, deleted: false, order_id: null },
            { id: gone.id, has_account: false, deleted: true, order_id: null },
          ],
        });
        const days = (Date.parse(points.warranty[0].until) - Date.now()) / 86_400_000;
        expect(days).toBeGreaterThan(363);
        expect(days).toBeLessThan(367);

        // More money received than the order costs: a refund to check.
        await container
          .resolve(Modules.ORDER)
          .addOrderTransactions([{ order_id: id, amount: due + 250, currency_code: "bdt" }]);
        expect(await pointsOf(rahim.id)).toMatchObject({
          unpaid: [],
          owed: [{ order: number, amount: 250 }],
        });

        const unread = await erase(rahim.id);
        expect([unread.status, unread.data.message]).toEqual([
          409,
          expect.stringContaining("still has open returns, warranties or amounts"),
        ]);
        expect(await emailOf(rahim.id)).toBe("rahim@example.test");
        // What was on the screen before the last payment does not count for it.
        const stale = await erase(rahim.id, { open_points_seen: points.fingerprint });
        expect(stale.status).toBe(409);
        expect(await emailOf(rahim.id)).toBe("rahim@example.test");
        const { fingerprint } = await pointsOf(rahim.id);
        const done = await erase(rahim.id, { open_points_seen: fingerprint });
        expect([done.status, done.data.done_email]).toEqual([200, null]);
        expect(await emailOf(rahim.id)).toBeNull();
      });

      it("the export lists the request; deleting the customer record takes it along", async () => {
        const rahim = await newCustomer(api, store, "rahim@example.test");
        await ask(rahim);
        const admin = { headers: owner.headers, ...ok };
        const data = (await api.get(`/admin/customers/${rahim.id}/personal-data`, admin)).data;
        expect(data.deletion_request).toEqual([{ locale: "en", created_at: expect.any(String) }]);
        // Refused in the admin (issue 2010); code can still do it.
        expect((await api.delete(`/admin/customers/${rahim.id}`, admin)).status).toBe(403);
        expect(await requests()).toHaveLength(1);
        await removeCustomerAccountWorkflow(container).run({ input: { customerId: rahim.id } });
        expect(await requests()).toHaveLength(0);
      });
    });
  },
});
