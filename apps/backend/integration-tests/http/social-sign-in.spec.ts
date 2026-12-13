import { createHmac } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

// Google sign-in (#920): the account step after the callback. Google itself is not called: the
// Google login is made in-process with the profile the provider stores after checking the ID
// token (src/modules/auth-google), then the HTTP routes run as the storefront calls them.

// The provider is on, as in production (nothing here calls Google). Set before the runner loads
// medusa-config.ts (its `env` option is applied only after that), removed after this file.
const GOOGLE_ENV = {
  GOOGLE_CLIENT_ID: "test-client.apps.googleusercontent.com",
  GOOGLE_CLIENT_SECRET: "test-secret",
  STOREFRONT_URL: "https://shop.example.test",
  FACEBOOK_APP_ID: "1234567890",
  FACEBOOK_APP_SECRET: "test-facebook-secret",
};
const previousEnv = Object.fromEntries(Object.keys(GOOGLE_ENV).map((k) => [k, process.env[k]]));
Object.assign(process.env, GOOGLE_ENV);
afterAll(() => {
  for (const [k, v] of Object.entries(previousEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("Google sign-in: account step (#920)", () => {
      let store: Record<string, string>;
      let sub = 0;

      beforeEach(async () => {
        resetRateLimits();
        const seeded = await seedStore(getContainer(), client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
      });

      /** A token for a Google login with no customer yet, as the callback answers it. */
      async function googleToken(email: string, verified = true) {
        const container = getContainer();
        const [identity] = await container.resolve(Modules.AUTH).createAuthIdentities([
          {
            provider_identities: [
              {
                provider: "google",
                entity_id: `google-sub-${++sub}`,
                user_metadata: {
                  email,
                  ...(verified ? { email_verified: true } : {}),
                  given_name: "Karim",
                  family_name: "Ahmed",
                },
              },
            ],
          },
        ]);
        const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
        return generateJwtToken(
          {
            actor_id: "",
            actor_type: "customer",
            auth_identity_id: identity!.id,
            auth_provider: "google",
            app_metadata: {},
            user_metadata: {},
          },
          { secret: http.jwtSecret, expiresIn: "1h" },
        );
      }

      const finish = (token: string, body: object = { terms_accepted: true }) =>
        api.post("/store/customers/google", body, {
          headers: { ...store, ...bearer(token) },
          ...ok,
        });

      async function phonepassCustomer(phone: string, email: string) {
        const reg = await api.post(
          "/auth/customer/phonepass/register",
          { phone, password: "camera-1234", email },
          ok,
        );
        const created = await api.post(
          "/store/customers",
          { first_name: "Rahim", last_name: "Uddin", email },
          { headers: { ...store, ...bearer(reg.data.token) }, ...ok },
        );
        expect(created.status).toBe(200);
        return created.data.customer as { id: string };
      }

      async function auditActions(entityId: string) {
        const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        let entries: { action: string; after: unknown }[] = [];
        for (const end = Date.now() + 5000; !entries.length && Date.now() < end;) {
          entries = (await audit.listAuditEntries({ entity_id: entityId })) as typeof entries;
          await new Promise((r) => setTimeout(r, 100));
        }
        return entries;
      }

      it("creates a customer from the verified Google profile, with no phone", async () => {
        const token = await googleToken("karim@example.test");
        const res = await finish(token);
        expect(res.status).toBe(200);
        expect(res.data).toMatchObject({ result: "created", has_phone: false });

        const [customer] = await getContainer()
          .resolve(Modules.CUSTOMER)
          .listCustomers({ id: res.data.customer_id });
        expect(customer).toMatchObject({
          email: "karim@example.test",
          first_name: "Karim",
          last_name: "Ahmed",
          has_account: true,
          phone: null,
        });
        expect(customer!.metadata).toMatchObject({ signed_up_with: "google" });
        expect(customer!.metadata?.terms_accepted_at).toEqual(expect.any(String));

        // The refreshed token carries the customer: the storefront's session.
        const refreshed = await api.post(
          "/auth/token/refresh",
          {},
          { headers: bearer(token), ...ok },
        );
        expect(refreshed.status).toBe(200);
        const me = await api.get("/store/customers/me", {
          headers: { ...store, ...bearer(refreshed.data.token) },
          ...ok,
        });
        expect(me.data.customer.id).toBe(res.data.customer_id);

        // Signing in again: the same account.
        const again = await finish(refreshed.data.token);
        expect(again.data).toMatchObject({ result: "existing", customer_id: res.data.customer_id });

        const entries = await auditActions(res.data.customer_id);
        expect(entries.map((e) => e.action)).toEqual(["customer.google_created"]);
        expect(JSON.stringify(entries)).not.toContain("karim@example.test");
      });

      it("links to the existing account with the same email: no duplicate", async () => {
        const existing = await phonepassCustomer("01712345678", "rahim@example.test");
        const res = await finish(await googleToken("rahim@example.test"));
        expect(res.status).toBe(200);
        expect(res.data).toEqual({
          customer_id: existing.id,
          result: "linked",
          has_phone: true,
          has_email: true,
        });

        const all = await getContainer()
          .resolve(Modules.CUSTOMER)
          .listCustomers({ email: "rahim@example.test", has_account: true });
        expect(all).toHaveLength(1);
        expect((await auditActions(existing.id)).map((e) => e.action)).toContain(
          "customer.google_linked",
        );

        // The phonepass login still works.
        const login = await api.post(
          "/auth/customer/phonepass",
          { identifier: "01712345678", password: "camera-1234" },
          ok,
        );
        expect(login.status).toBe(200);
      });

      it("never trusts an unverified email: no account is created or linked", async () => {
        await phonepassCustomer("01812345678", "victim@example.test");
        const res = await finish(await googleToken("victim@example.test", false));
        expect(res.status).toBe(403);
        expect(res.data.code).toBe("email_not_verified");
        const all = await getContainer()
          .resolve(Modules.CUSTOMER)
          .listCustomers({ email: "victim@example.test", has_account: true });
        expect(all).toHaveLength(1);
      });

      it("refuses a login that is not Google", async () => {
        const container = getContainer();
        const { authIdentity } = await container
          .resolve(Modules.AUTH)
          .register("emailpass", { body: { email: "x@example.test", password: "camera-1234" } });
        const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
        const token = generateJwtToken(
          {
            actor_id: "",
            actor_type: "customer",
            auth_identity_id: authIdentity!.id,
            app_metadata: {},
            user_metadata: {},
          },
          { secret: http.jwtSecret, expiresIn: "1h" },
        );
        expect((await finish(token)).status).toBe(401);
        expect(
          (await api.post("/store/customers/google", {}, { headers: store, ...ok })).status,
        ).toBe(401);
      });

      it("a Google login cannot create its customer through POST /store/customers", async () => {
        const res = await api.post(
          "/store/customers",
          { first_name: "Mallory", email: "someone-else@example.test" },
          { headers: { ...store, ...bearer(await googleToken("mallory@example.test")) }, ...ok },
        );
        expect(res.status).toBe(403);
      });

      it("GET /auth/customer/google answers Google's address with our fixed callback", async () => {
        const res = await api.get(
          "/auth/customer/google?callback_url=https%3A%2F%2Fevil.test%2Fcb",
          ok,
        );
        expect(`${res.status} ${JSON.stringify(res.data)}`).toMatch(/^200 /);
        const location = new URL(res.data.location);
        expect(location.origin).toBe("https://accounts.google.com");
        expect(location.searchParams.get("redirect_uri")).toBe(
          "https://shop.example.test/account/google/callback",
        );
        expect(location.searchParams.get("client_id")).toBe(
          "test-client.apps.googleusercontent.com",
        );
        expect(location.searchParams.get("state")).toMatch(/^[0-9a-f]{64}$/);
      });

      it("a callback with an unknown state is refused", async () => {
        const res = await api.post("/auth/customer/google/callback?code=x&state=unknown", {}, ok);
        expect(res.status).toBe(401);
      });

      it("the start route is GET only (core would read a callback_url from a POST body)", async () => {
        const res = await api.post(
          "/auth/customer/google",
          { callback_url: "https://evil.test/cb" },
          ok,
        );
        expect(res.status).toBe(405);
      });
    });

    describe("Facebook sign-in (#920)", () => {
      let store: Record<string, string>;
      let fbId = 1000;

      beforeEach(async () => {
        resetRateLimits();
        const seeded = await seedStore(getContainer(), client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
      });

      /** A Facebook login as the provider stores it, and its token before the account step. */
      async function facebookLogin(meta: Record<string, unknown>) {
        const container = getContainer();
        const entityId = String(++fbId);
        const [identity] = await container.resolve(Modules.AUTH).createAuthIdentities([
          {
            provider_identities: [
              { provider: "facebook", entity_id: entityId, user_metadata: meta },
            ],
          },
        ]);
        const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
        const token = generateJwtToken(
          {
            actor_id: "",
            actor_type: "customer",
            auth_identity_id: identity!.id,
            auth_provider: "facebook",
            app_metadata: {},
            user_metadata: {},
          },
          { secret: http.jwtSecret, expiresIn: "1h" },
        );
        return { token, entityId };
      }
      const finish = (token: string) =>
        api.post(
          "/store/customers/facebook",
          { terms_accepted: true },
          { headers: { ...store, ...bearer(token) }, ...ok },
        );

      async function phonepassCustomer(phone: string, email: string, first = "Rahim") {
        const reg = await api.post(
          "/auth/customer/phonepass/register",
          { phone, password: "camera-1234", email },
          ok,
        );
        const created = await api.post(
          "/store/customers",
          { first_name: first, last_name: "Uddin", email },
          { headers: { ...store, ...bearer(reg.data.token) }, ...ok },
        );
        return created.data.customer as { id: string };
      }

      it("with an email: links to the account that has it", async () => {
        const existing = await phonepassCustomer("01712345678", "rahim@example.test");
        const { token } = await facebookLogin({
          email: "rahim@example.test",
          email_verified: true,
          given_name: "Rahim",
        });
        const res = await finish(token);
        expect(res.data).toEqual({
          customer_id: existing.id,
          result: "linked",
          has_phone: true,
          has_email: true,
        });
      });

      it("without an email: a new account from the profile, never linked by name", async () => {
        await phonepassCustomer("01812345678", "rahim2@example.test", "Rahim");
        const { token } = await facebookLogin({ given_name: "Rahim", family_name: "Uddin" });
        const res = await finish(token);
        expect(res.data).toMatchObject({ result: "created", has_phone: false, has_email: false });
        const [customer] = await getContainer()
          .resolve(Modules.CUSTOMER)
          .listCustomers({ id: res.data.customer_id });
        expect(customer).toMatchObject({ email: null, first_name: "Rahim", phone: null });
        expect(customer!.metadata).toMatchObject({ signed_up_with: "facebook" });
      });

      it("a Facebook login cannot create its customer through POST /store/customers", async () => {
        const { token } = await facebookLogin({ given_name: "M" });
        const res = await api.post(
          "/store/customers",
          { first_name: "M", email: "someone@example.test" },
          { headers: { ...store, ...bearer(token) }, ...ok },
        );
        expect(res.status).toBe(403);
      });

      it("GET start answers Facebook's dialog with our fixed callback; POST is refused", async () => {
        const res = await api.get("/auth/customer/facebook", ok);
        expect(`${res.status} ${JSON.stringify(res.data)}`).toMatch(/^200 /);
        const location = new URL(res.data.location);
        expect(location.origin + location.pathname).toBe(
          "https://www.facebook.com/v26.0/dialog/oauth",
        );
        expect(location.searchParams.get("redirect_uri")).toBe(
          "https://shop.example.test/account/facebook/callback",
        );
        expect(location.searchParams.get("scope")).toBe("public_profile,email");
        expect(location.searchParams.get("state")).toMatch(/^[0-9a-f]{64}$/);
        expect((await api.post("/auth/customer/facebook", {}, ok)).status).toBe(405);
        const unknown = await api.post(
          "/auth/customer/facebook/callback?code=x&state=nope",
          {},
          ok,
        );
        expect(unknown.status).toBe(401);
      });

      describe("data deletion callback (Meta)", () => {
        const sign = (payload: object, secret = "test-facebook-secret") => {
          const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
          const sig = createHmac("sha256", secret).update(body).digest("base64url");
          return `${sig}.${body}`;
        };
        const post = (signed: string) =>
          api.post(
            "/hooks/facebook/data-deletion",
            new URLSearchParams({ signed_request: signed }).toString(),
            { headers: { "content-type": "application/x-www-form-urlencoded" }, ...ok },
          );

        it("removes the Facebook login, keeps the account, answers url + code", async () => {
          const { token, entityId } = await facebookLogin({ given_name: "Karim" });
          const customerId = (await finish(token)).data.customer_id as string;
          const res = await post(
            sign({ algorithm: "HMAC-SHA256", user_id: entityId, issued_at: 1 }),
          );
          expect(res.status).toBe(200);
          expect(res.data.confirmation_code).toMatch(/^[0-9a-f]{16}$/);
          expect(res.data.url).toBe(
            `https://shop.example.test/account/facebook/deletion?code=${res.data.confirmation_code}`,
          );
          const auth = getContainer().resolve(Modules.AUTH);
          expect(
            await auth.listProviderIdentities({ provider: "facebook", entity_id: entityId }),
          ).toHaveLength(0);
          const [customer] = await getContainer()
            .resolve(Modules.CUSTOMER)
            .listCustomers({ id: customerId });
          expect(customer).toBeDefined();
          const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          let entries: { action: string }[] = [];
          for (const end = Date.now() + 5000; !entries.length && Date.now() < end;) {
            entries = (await audit.listAuditEntries({
              entity_id: customerId,
              action: "customer.facebook_data_deleted",
            })) as typeof entries;
            await new Promise((r) => setTimeout(r, 100));
          }
          expect(entries).toHaveLength(1);
        });

        it("a wrong signature is refused and nothing is removed", async () => {
          const { entityId } = await facebookLogin({ given_name: "Karim" });
          const res = await post(sign({ algorithm: "HMAC-SHA256", user_id: entityId }, "wrong"));
          expect(res.status).toBe(400);
          expect(
            await getContainer()
              .resolve(Modules.AUTH)
              .listProviderIdentities({ provider: "facebook", entity_id: entityId }),
          ).toHaveLength(1);
        });
      });
    });
  },
});
