import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { confirmCustomerEmail } from "../../src/lib/email-confirmation";
import { joinGuestOrders } from "../../src/lib/order-join";
import { GUEST_GONE, NOT_JOINED, RETURN_ASKED } from "../../src/lib/order-join-undo";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import GoogleAuthService from "../../src/modules/auth-google/service";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { customerReturnRequestWorkflow } from "../../src/workflows/orders/customer-return-request";
import { configureEmail, mockBrevo } from "../helpers/email";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// What starts the join of orders placed without signing in, what the customer reads, and the way
// back for staff (issue 2112). The rules of the join: order-join.spec.ts.

// The Google provider is on, as in production (nothing here calls Google). Set before the runner
// loads medusa-config.ts, removed after this file.
const GOOGLE_ENV = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
const previousEnv = GOOGLE_ENV.map((k) => process.env[k]);
for (const k of GOOGLE_ENV) process.env[k] = "test-client.apps.googleusercontent.com";
afterAll(() =>
  GOOGLE_ENV.forEach((k, i) => {
    if (previousEnv[i] === undefined) delete process.env[k];
    else process.env[k] = previousEnv[i];
  }),
);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PASSWORD = ["t", "live", "spec", "Z9"].join("-");
const JOINED = "Earlier orders were added to your account";
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

type Rows = Record<string, unknown>[];
type Pg = { raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Rows }> };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("what starts the join, and the way back (issue 2112)", () => {
      let store: Record<string, string>;
      let brevo: ReturnType<typeof mockBrevo>;
      const storefrontUrl = process.env.STOREFRONT_URL;
      const clientId = process.env.CLIENT;

      beforeEach(async () => {
        resetRateLimits();
        brevo = mockBrevo();
        process.env.STOREFRONT_URL = "https://shop.example.test";
        process.env.CLIENT = client!.id;
        const seeded = await seedStore(getContainer(), client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        await configureEmail(getContainer());
      });

      afterEach(() => {
        jest.restoreAllMocks();
        if (storefrontUrl === undefined) delete process.env.STOREFRONT_URL;
        else process.env.STOREFRONT_URL = storefrontUrl;
        if (clientId === undefined) delete process.env.CLIENT;
        else process.env.CLIENT = clientId;
      });

      const sql = async (query: string, bindings: unknown[] = []) =>
        (
          await (getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as Pg).raw(
            query,
            bindings,
          )
        ).rows;
      async function until<T>(read: () => T | Promise<T>, done: (value: T) => boolean) {
        let value = await read();
        for (let i = 0; i < 200 && !done(value); i++) {
          await new Promise((r) => setTimeout(r, 50));
          value = await read();
        }
        return value;
      }
      const ownerOf = async (orderId: string) =>
        (await sql(`select customer_id from "order" where id = ?`, [orderId]))[0]!.customer_id;
      const becomes = async (orderId: string, customerId: string) =>
        expect(
          await until(
            () => ownerOf(orderId),
            (id) => id === customerId,
          ),
        ).toBe(customerId);
      const joinedMails = (email: string) =>
        brevo.sent.filter((m) => m.to === email && m.subject === JOINED);
      const login = (phone: string) =>
        api.post("/auth/customer/phonepass", { identifier: phone, password: PASSWORD }, ok);

      async function signUp(phone: string, email: string) {
        const reg = await api.post(
          "/auth/customer/phonepass/register",
          { phone, password: PASSWORD, email },
          ok,
        );
        const created = await api.post(
          "/store/customers",
          { first_name: "Rahim", last_name: "Uddin", email },
          { headers: { ...store, ...bearer(reg.data.token) }, ...ok },
        );
        expect(created.status).toBe(200);
        const { token } = (await login(phone)).data;
        return {
          id: created.data.customer.id as string,
          auth: { headers: { ...store, ...bearer(token) }, ...ok },
        };
      }
      const confirmed = (id: string, email: string) =>
        confirmCustomerEmail(getContainer(), id, email, "link", true);
      const guestOrder = async (email: string, phone: string) =>
        (
          await placeOrder(api, getContainer(), {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            email,
            address: { phone },
          })
        ).order.id;

      it("the confirm link opened while signed in adds the order, and one email says so", async () => {
        const email = "link@example.test";
        const orderId = await guestOrder(email, "01711211301");
        const me = await signUp("01711211301", email);
        const [mail] = await until(
          () => brevo.sent.filter((m) => m.to === email && m.text.includes("#token=")),
          (found) => found.length > 0,
        );
        // Whoever reads it sees that an account was made, and with which number.
        expect(mail!.text).toContain("An account was created with this email address");
        expect(mail!.text).toContain("017******01");
        expect(mail!.text).not.toContain("01711211301");
        expect(mail!.text).toContain("Don't forward this link.");
        expect(await ownerOf(orderId)).not.toBe(me.id);

        const token = /#token=([\w-]+)/.exec(mail!.text)![1];
        const done = await api.post("/store/customers/email-confirm", { token }, me.auth);
        expect(done.data).toEqual({ ok: true, kind: "confirmed", holder: true });
        await becomes(orderId, me.id);
        const [told] = await until(
          () => joinedMails(email),
          (found) => found.length > 0,
        );
        expect(told!.text).toContain("https://shop.example.test/account/orders");
        expect(told!.text).not.toContain(orderId);
        expect(told!.text).toContain(
          "Not your orders, or didn't you make an account with us? Call us.",
        );
      });

      it("a sign-in adds the order; with a Google login for another address it does not", async () => {
        const email = "again@example.test";
        const orderId = await guestOrder(email, "01711211302");
        const me = await signUp("01711211302", email);
        // Before the confirmation: the sign-up's own sign-in starts a join that may run late, and
        // it must already see this Google login.
        const [google] = await getContainer()
          .resolve(Modules.AUTH)
          .createAuthIdentities([
            {
              app_metadata: { customer_id: me.id },
              provider_identities: [
                {
                  provider: "google",
                  entity_id: "g-live-other",
                  user_metadata: { email: "somebody@example.test", email_verified: true },
                },
              ],
            },
          ]);
        await confirmed(me.id, email);
        // Both ways to sign in to this account.
        expect((await login("01711211302")).status).toBe(200);
        const { http } = getContainer().resolve(
          ContainerRegistrationKeys.CONFIG_MODULE,
        ).projectConfig;
        const token = generateJwtToken(
          {
            actor_id: me.id,
            actor_type: "customer",
            auth_identity_id: google!.id,
            app_metadata: { customer_id: me.id },
          },
          { secret: http.jwtSecret!, expiresIn: "1h" },
        );
        const viaGoogle = await api.post(
          "/store/customers/google",
          {},
          { headers: { ...store, ...bearer(token) }, ...ok },
        );
        expect(viaGoogle.data).toMatchObject({ result: "existing", customer_id: me.id });
        await new Promise((r) => setTimeout(r, 1500));
        expect(await ownerOf(orderId)).not.toBe(me.id);
        expect(joinedMails(email)).toHaveLength(0);

        await getContainer().resolve(Modules.AUTH).deleteAuthIdentities([google!.id]);
        expect((await login("01711211302")).status).toBe(200);
        await becomes(orderId, me.id);
      });

      it("Profile: disconnecting a Google login for another address, or connecting the account's own, joins at once", async () => {
        const auth = getContainer().resolve(Modules.AUTH);
        const google = "/store/customers/me/google";
        const first = "disconnect@example.test";
        const one = await guestOrder(first, "01711211306");
        const away = await signUp("01711211306", first);
        await auth.createAuthIdentities([
          {
            app_metadata: { customer_id: away.id },
            provider_identities: [
              {
                provider: "google",
                entity_id: "g-live-away",
                user_metadata: { email: "somebody@example.test", email_verified: true },
              },
            ],
          },
        ]);
        await confirmed(away.id, first);
        expect((await api.delete(google, away.auth)).status).toBe(200);
        await becomes(one, away.id);

        // Google's answer as the provider sees it after checking the ID token.
        const answers = async (sub: string, email: string) => {
          await auth.createAuthIdentities([
            {
              provider_identities: [{ provider: "google", entity_id: sub, user_metadata: {} }],
            },
          ]);
          jest
            .spyOn(
              Object.getPrototypeOf(GoogleAuthService.prototype) as never,
              "validateCallback" as never,
            )
            .mockResolvedValue({
              success: true,
              authIdentity: { id: "ignored" },
              providerData: { claims: { sub, email, email_verified: true } },
            } as never);
        };
        const connect = async (me: typeof away) => {
          const { grant } = (
            await api.post(`${google}/connect-grant`, { current_password: PASSWORD }, me.auth)
          ).data;
          return api.post(`${google}/connect`, { code: "c", state: "s", grant }, me.auth);
        };
        // The account's own address: that also confirms the email.
        const second = "connect@example.test";
        const two = await guestOrder(second, "01711211307");
        const own = await signUp("01711211307", second);
        await answers("g-live-own", second);
        expect((await connect(own)).status).toBe(200);
        await becomes(two, own.id);

        // Another address: nothing joins. The Google login comes before the confirmation, so a
        // join that the sign-up or the order started and that runs late already sees it.
        const third = "connect-other@example.test";
        const three = await guestOrder(third, "01711211308");
        const other = await signUp("01711211308", third);
        await answers("g-live-third", "somebody-else@example.test");
        expect((await connect(other)).status).toBe(200);
        await confirmed(other.id, third);
        expect(await joinGuestOrders(getContainer(), other.id, "google_changed")).toEqual([]);
        await new Promise((r) => setTimeout(r, 1500));
        expect(await ownerOf(three)).not.toBe(other.id);
      });

      it("a password change that removes a Google login for another address joins at once", async () => {
        const email = "password@example.test";
        const orderId = await guestOrder(email, "01711211309");
        const me = await signUp("01711211309", email);
        await getContainer()
          .resolve(Modules.AUTH)
          .createAuthIdentities([
            {
              app_metadata: { customer_id: me.id },
              provider_identities: [
                {
                  provider: "google",
                  entity_id: "g-live-password",
                  user_metadata: { email: "somebody@example.test", email_verified: true },
                },
              ],
            },
          ]);
        await confirmed(me.id, email);
        expect(await joinGuestOrders(getContainer(), me.id, "sign_in")).toEqual([]);
        const changed = await api.post(
          "/store/customers/me/password",
          { current_password: PASSWORD, new_password: `${PASSWORD}-new` },
          me.auth,
        );
        expect([changed.status, changed.data.google_removed]).toEqual([200, true]);
        await becomes(orderId, me.id);
      });

      it("a Google customer adds the mobile number: the order joins", async () => {
        const email = "google-number@example.test";
        const orderId = await guestOrder(email, "01711211303");
        const container = getContainer();
        const [identity] = await container.resolve(Modules.AUTH).createAuthIdentities([
          {
            provider_identities: [
              {
                provider: "google",
                entity_id: "g-live-number",
                user_metadata: { email, email_verified: true, given_name: "Rahim" },
              },
            ],
          },
        ]);
        const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
        const as = (actor_id: string) => ({
          headers: {
            ...store,
            ...bearer(
              generateJwtToken(
                {
                  actor_id,
                  actor_type: "customer",
                  auth_identity_id: identity!.id,
                  app_metadata: {},
                },
                { secret: http.jwtSecret!, expiresIn: "1h" },
              ),
            ),
          },
          ...ok,
        });
        const made = await api.post("/store/customers/google", {}, as(""));
        expect(made.data).toMatchObject({ result: "created", has_phone: false });
        const id = made.data.customer_id as string;
        const saved = await api.post("/store/customers/me", { phone: "01711211303" }, as(id));
        expect(saved.status).toBe(200);
        await becomes(orderId, id);
      });

      it("an order placed signed out joins at once, without another email; its own browser still finds it", async () => {
        const email = "signed-out@example.test";
        const me = await signUp("01711211304", email);
        await confirmed(me.id, email);
        const orderId = await guestOrder(email, "01711211304");
        await becomes(orderId, me.id);
        expect(joinedMails(email)).toHaveLength(0);

        // The answer to "Place order" was lost: the guest's cart and number still open it.
        const [cart] = await sql(`select cart_id from order_cart where order_id = ?`, [orderId]);
        const ask = (phone: string) =>
          api.post(
            "/store/orders/placed",
            { cart_id: cart!.cart_id, phone },
            { headers: store, ...ok },
          );
        expect((await ask("01711211304")).data.order_id).toBe(orderId);
        expect((await ask("01711211399")).status).toBe(404);
      });

      it("staff move an order back to the guest: once, logged, for good; refused with a reason", async () => {
        await seedRoles(getContainer());
        const owner = await staffUser(getContainer(), "owner");
        const reader = await staffUser(getContainer(), "support_readonly");
        const email = "back@example.test";
        const me = await signUp("01711211305", email);
        const orderId = await guestOrder(email, "01711211305");
        const guest = (await ownerOf(orderId)) as string;
        const path = `/admin/orders/${orderId}/joined-account`;
        const get = async () => (await api.get(path, { headers: owner.headers })).data.joined_at;
        const back = (who = owner) => api.delete(path, { headers: who.headers, ...ok });

        // Not joined: nothing to move back.
        expect(await get()).toBeNull();
        expect((await back()).data).toMatchObject({ code: "not_moved", message: NOT_JOINED });

        await confirmed(me.id, email);
        await login("01711211305");
        await becomes(orderId, me.id);
        expect(await get()).toEqual(expect.any(String));
        expect((await back(reader)).status).toBe(403);
        expect((await api.delete(path, ok)).status).toBe(401);

        const orders = getContainer().resolve(Modules.ORDER);
        const change = await orders.createOrderChange({ order_id: orderId, change_type: "edit" });
        await orders.addOrderAction({
          order_id: orderId,
          order_change_id: change.id,
          version: change.version,
          action: "ITEM_UPDATE",
          details: {},
        });
        expect(await back()).toMatchObject({ status: 409, data: { code: "order_change_open" } });
        await orders.cancelOrderChange(change.id);

        await sql(`update customer set deleted_at = now() where id = ?`, [guest]);
        expect(await back()).toMatchObject({ status: 409, data: { message: GUEST_GONE } });
        await sql(`update customer set deleted_at = null where id = ?`, [guest]);
        expect(await ownerOf(orderId)).toBe(me.id);

        const both = await Promise.all([back(), back()]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(await ownerOf(orderId)).toBe(guest);
        expect(await get()).toBeNull();
        expect(
          await sql(
            `select actor_user_id, before, after from audit_entry
              where entity_id = ? and action = 'order.left_account'`,
            [orderId],
          ),
        ).toEqual([
          {
            actor_user_id: owner.user.id,
            before: { customer_id: me.id },
            after: { customer_id: guest },
          },
        ]);
        expect((await api.get("/store/orders", me.auth)).data.orders).toHaveLength(0);

        // It never joins by itself again; another order still does.
        const other = await guestOrder(email, "01711211305");
        await becomes(other, me.id);
        await login("01711211305");
        await new Promise((r) => setTimeout(r, 1000));
        expect(await ownerOf(orderId)).toBe(guest);
      });

      it("a return the account asked for: a live one keeps the order there, a declined, cancelled or finished one does not", async () => {
        await seedRoles(getContainer());
        const owner = await staffUser(getContainer(), "owner");
        const staff = { headers: owner.headers, ...ok };
        const orders = getContainer().resolve(Modules.ORDER);
        const email = "returns@example.test";
        const me = await signUp("01711211309", email);
        await confirmed(me.id, email);

        /** An order in the account whose delivered line the account asked to return. */
        async function asked() {
          const orderId = await guestOrder(email, "01711211309");
          await becomes(orderId, me.id);
          const { items } = await orders.retrieveOrder(orderId, { relations: ["items"] });
          const lines = [{ id: items![0]!.id, quantity: 1 }];
          const location = (
            await getContainer().resolve(Modules.STOCK_LOCATION).listStockLocations({})
          )[0]!.id;
          const post = async (path: string, body: object = {}) => {
            const res = await api.post(path, body, staff);
            expect(`${path} ${res.status} ${JSON.stringify(res.data).slice(0, 200)}`).toContain(
              `${path} 200 `,
            );
            return res;
          };
          await post(`/admin/orders/${orderId}/fulfillments`, {
            items: lines,
            location_id: location,
          });
          const [parcel] = await sql(
            `select fulfillment_id as id from order_fulfillment where order_id = ?`,
            [orderId],
          );
          const base = `/admin/orders/${orderId}/fulfillments/${parcel!.id}`;
          await post(`${base}/shipments`, {
            items: lines,
            labels: [{ tracking_number: "RR-000001", tracking_url: "", label_url: "" }],
          });
          await post(`${base}/mark-as-delivered`);
          const [reason] = await orders.listReturnReasons({});
          const { result } = await customerReturnRequestWorkflow(getContainer()).run({
            input: {
              order_id: orderId,
              customer_id: me.id,
              location_id: location,
              reason_id: reason!.id,
              note: null,
              items: lines,
            },
          });
          return { orderId, returnPath: `/admin/returns/${result}`, lines, post };
        }
        const back = (id: string) => api.delete(`/admin/orders/${id}/joined-account`, staff);

        const declined = await asked();
        expect(await back(declined.orderId)).toMatchObject({
          status: 409,
          data: { code: "order_change_open" },
        });
        expect((await api.delete(`${declined.returnPath}/request`, staff)).status).toBe(200);
        expect((await back(declined.orderId)).status).toBe(200);

        const cancelled = await asked();
        await cancelled.post(`${cancelled.returnPath}/request`);
        expect(await back(cancelled.orderId)).toMatchObject({
          status: 409,
          data: { message: RETURN_ASKED },
        });
        expect(await ownerOf(cancelled.orderId)).toBe(me.id);
        await cancelled.post(`${cancelled.returnPath}/cancel`);
        expect((await back(cancelled.orderId)).status).toBe(200);

        const received = await asked();
        await received.post(`${received.returnPath}/request`);
        await received.post(`${received.returnPath}/receive`);
        await received.post(`${received.returnPath}/receive-items`, { items: received.lines });
        await received.post(`${received.returnPath}/receive/confirm`);
        expect(await back(received.orderId)).toMatchObject({
          status: 409,
          data: { message: RETURN_ASKED },
        });
        await received.post(`${received.returnPath}/notice`, { finished: true });
        expect((await back(received.orderId)).status).toBe(200);
      });
    });
  },
});
