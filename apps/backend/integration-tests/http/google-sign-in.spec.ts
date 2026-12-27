import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import { shopperActor } from "../../src/lib/google-customer";
import { erasePersonalData } from "../../src/lib/personal-data";
import { notifyLoginAdded } from "../../src/lib/google-connect-grant";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import GoogleAuthService from "../../src/modules/auth-google/service";
import removeAccountEmail from "../../src/scripts/remove-account-email";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

// The "new way to sign in" email (issue 1557) is checked as a call; nothing is sent.
jest.mock("../../src/lib/google-connect-grant", () => ({
  ...jest.requireActual("../../src/lib/google-connect-grant"),
  notifyLoginAdded: jest.fn(async () => undefined),
}));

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
        let entries: {
          action: string;
          after: unknown;
          actor_role: string | null;
          ip: string | null;
          user_agent: string | null;
        }[] = [];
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
        // A shopper's audit row keeps no IP or browser (issue 1506, docs/privacy-data-map.md).
        expect(entries[0]).toMatchObject({ actor_role: "customer", ip: null, user_agent: null });
      });

      it("erasing a customer ends the Google session of theirs at once", async () => {
        const token = await googleToken("erase@example.test");
        const { customer_id } = (await finish(token)).data;
        const refreshed = await api.post(
          "/auth/token/refresh",
          {},
          { headers: bearer(token), ...ok },
        );
        const headers = { ...store, ...bearer(refreshed.data.token) };
        const me = async () => (await api.get("/store/customers/me", { headers, ...ok })).status;
        expect(await me()).toBe(200);
        await seedRoles(getContainer());
        const owner = await staffUser(getContainer(), "owner");
        const erased = await api.post(
          `/admin/customers/${customer_id}/erase`,
          { confirm: "ERASE" },
          { headers: owner.headers, ...ok },
        );
        expect(erased.status).toBe(200);
        expect(await me()).toBe(401);
      });

      it("a Google account adds its mobile number once; then it cannot be changed or cleared", async () => {
        const token = await googleToken("phone@example.test");
        await finish(token);
        const refreshed = await api.post(
          "/auth/token/refresh",
          {},
          { headers: bearer(token), ...ok },
        );
        const headers = { ...store, ...bearer(refreshed.data.token) };
        const update = (phone: unknown) =>
          api.post("/store/customers/me", { phone }, { headers, ...ok });

        // No number yet: an empty field is saved as no phone, never "" (issue 1614).
        const empty = await update("");
        expect(empty.status).toBe(200);
        expect(empty.data.customer.phone).toBeNull();

        const added = await update("+880 1712-345678");
        expect(added.status).toBe(200);
        expect(added.data.customer.phone).toBe("01712345678");
        // The same number again is fine (a form that re-sends it).
        expect((await update("01712345678")).status).toBe(200);
        for (const phone of ["01812345678", "", null]) {
          const res = await update(phone);
          expect([JSON.stringify(phone), res.status]).toEqual([JSON.stringify(phone), 400]);
        }
        const me = await api.get("/store/customers/me", { headers, ...ok });
        expect(me.data.customer.phone).toBe("01712345678");
      });

      it("staff cannot change the email of an account that signs in with Google; the answer says where it comes from", async () => {
        const token = await googleToken("rahim@example.test");
        await finish(token);
        const container = getContainer();
        await seedRoles(container);
        const { headers } = await staffUser(container, "owner");
        const [customer] = await container
          .resolve(Modules.CUSTOMER)
          .listCustomers({ email: "rahim@example.test" });
        const res = await api.post(
          `/admin/customers/${customer!.id}`,
          { email: "new@example.test" },
          { headers, ...ok },
        );
        expect([res.status, res.data.code]).toEqual([400, "account_email"]);
        expect(res.data.message).toMatch(/signs in with Google/);
      });

      it("an email already on an account: refused, never linked or duplicated", async () => {
        const existing = await phonepassCustomer("01712345678", "rahim@example.test");
        const token = await googleToken("rahim@example.test");
        const res = await finish(token);
        expect(res.status).toBe(409);
        expect(res.data.code).toBe("email_in_use");

        const all = await getContainer()
          .resolve(Modules.CUSTOMER)
          .listCustomers({ email: "rahim@example.test", has_account: true });
        expect(all.map((c) => c.id)).toEqual([existing.id]);
        // The Google login stays unlinked: no session for that account.
        const refreshed = await api.post(
          "/auth/token/refresh",
          {},
          { headers: bearer(token), ...ok },
        );
        const me = await api.get("/store/customers/me", {
          headers: { ...store, ...bearer(refreshed.data.token ?? token) },
          ...ok,
        });
        expect(me.status).toBe(401);
      });

      describe("Profile: connect and disconnect Google", () => {
        const Base = Object.getPrototypeOf(GoogleAuthService.prototype) as object;

        /** Google's answer to a callback, as the provider sees it after checking the ID token. */
        async function googleAnswers(email: string) {
          const subject = `google-sub-${++sub}`;
          await getContainer()
            .resolve(Modules.AUTH)
            .createAuthIdentities([
              {
                provider_identities: [
                  { provider: "google", entity_id: subject, user_metadata: {} },
                ],
              },
            ]);
          jest.spyOn(Base as never, "validateCallback" as never).mockResolvedValue({
            success: true,
            authIdentity: { id: "ignored" },
            providerData: { claims: { sub: subject, email, email_verified: true } },
          } as never);
          return subject;
        }
        afterEach(() => jest.restoreAllMocks());

        async function signedIn(phone: string, email: string) {
          const customer = await phonepassCustomer(phone, email);
          const login = await api.post(
            "/auth/customer/phonepass",
            { identifier: phone, password: "camera-1234" },
            ok,
          );
          return { customer, headers: { ...store, ...bearer(login.data.token) } };
        }
        const grantFor = async (headers: Record<string, string>, password = "camera-1234") =>
          api.post(
            "/store/customers/me/google/connect-grant",
            { current_password: password },
            { headers, ...ok },
          );
        const connect = async (headers: Record<string, string>, grant?: string) =>
          api.post(
            "/store/customers/me/google/connect",
            { code: "c", state: "s", grant: grant ?? (await grantFor(headers)).data.grant },
            { headers, ...ok },
          );
        const logins = async (headers: Record<string, string>) =>
          (await api.get("/store/customers/me/logins", { headers, ...ok })).data.logins;

        it("connects Google to the signed-in account", async () => {
          const { customer, headers } = await signedIn("01712345678", "rahim@example.test");
          expect(await logins(headers)).toEqual({ password: true, google: false });
          await googleAnswers("rahim@example.test");
          const notice = jest.mocked(notifyLoginAdded);
          notice.mockClear();
          const res = await connect(headers);
          expect(`${res.status} ${JSON.stringify(res.data)}`).toMatch(/^200 /);
          // The account's email hears of the new way to sign in (issue 1557).
          expect(notice).toHaveBeenCalledTimes(1);
          expect(notice.mock.calls[0]![1]).toBe(customer.id);
          expect(await logins(headers)).toEqual({ password: true, google: true });
          expect((await auditActions(customer.id)).map((e) => e.action)).toContain(
            "customer.google_connected",
          );
        });

        it("connecting needs the current password: no grant, a wrong password or another customer's grant is refused (issue 1557)", async () => {
          const { headers } = await signedIn("01712345670", "reauth@example.test");
          const other = await signedIn("01712345671", "reauth2@example.test");
          await googleAnswers("reauth@example.test");

          const noGrant = await api.post(
            "/store/customers/me/google/connect",
            { code: "c", state: "s" },
            { headers, ...ok },
          );
          expect(noGrant.status).toBe(400);
          const forged = await connect(headers, "e30.forged");
          expect(forged.status).toBe(403);
          expect(forged.data.code).toBe("reauth_required");

          const wrong = await grantFor(headers, ["t", "wrong", "Z9"].join("-"));
          expect(wrong.status).toBe(401);
          expect(wrong.data.code).toBe("wrong_password");

          const othersGrant = (await grantFor(other.headers)).data.grant as string;
          const stolen = await connect(headers, othersGrant);
          expect(stolen.status).toBe(403);
          expect(await logins(headers)).toEqual({ password: true, google: false });
        });

        it("a Google login that belongs to another customer is refused", async () => {
          const created = await finish(await googleToken("karim@example.test"));
          expect(created.data.result).toBe("created");
          const { headers } = await signedIn("01812345678", "other@example.test");
          // Google answers with Karim's (already linked) login.
          const [karimLogin] = await getContainer()
            .resolve(Modules.AUTH)
            .listProviderIdentities(
              { provider: "google" },
              { select: ["entity_id", "auth_identity_id"] },
            )
            .then((all) => all.filter((p) => p.entity_id === `google-sub-${sub}`));
          jest.spyOn(Base as never, "validateCallback" as never).mockResolvedValue({
            success: true,
            authIdentity: { id: karimLogin!.auth_identity_id },
            providerData: {
              claims: {
                sub: karimLogin!.entity_id,
                email: "karim@example.test",
                email_verified: true,
              },
            },
          } as never);
          const res = await connect(headers);
          expect(res.status).toBe(409);
          expect(res.data.code).toBe("linked_elsewhere");
          expect(await logins(headers)).toEqual({ password: true, google: false });
        });

        it.each([
          [
            "the customer is erased",
            (id: string) => erasePersonalData(getContainer(), id, { actor: shopperActor() }),
          ],
          [
            "support takes the email off",
            (id: string) => removeAccountEmail({ container: getContainer(), args: [id, "force"] }),
          ],
        ])("connects nothing when %s while Google answers", async (_what, act) => {
          const { customer, headers } = await signedIn("01512345678", "between@example.test");
          const subject = await googleAnswers("between@example.test");
          const { grant } = (await grantFor(headers)).data;
          const answer = await (
            Base as { validateCallback: () => Promise<{ success: boolean }> }
          ).validateCallback();
          let acted = 0;
          jest.spyOn(Base as never, "validateCallback" as never).mockImplementation((async () => {
            await act(customer.id);
            acted++;
            return answer;
          }) as never);
          const res = await connect(headers, grant);
          expect(acted).toBe(1);
          expect([res.status, res.data.code]).toEqual([403, "reauth_required"]);
          const [login] = await getContainer()
            .resolve(Modules.AUTH)
            .listProviderIdentities(
              { provider: "google", entity_id: subject },
              { relations: ["auth_identity"] },
            );
          expect(login?.auth_identity?.app_metadata?.customer_id).toBeUndefined();
        });

        /** Both connects wait for the same row, then go on: neither saw the other's link before. */
        async function bothAtOnce(row: string, id: string, connects: () => Promise<Answer>[]) {
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const lock = await pg.transaction();
          let running: Promise<Answer>[] = [];
          try {
            await lock.raw(`select 1 from ${row} where id = ? for update`, [id]);
            running = connects();
            const waiting = async () =>
              (
                await pg.raw(
                  `select 1 from pg_stat_activity
                    where datname = current_database() and wait_event_type = 'Lock'`,
                )
              ).rows.length;
            for (const end = Date.now() + 20_000; (await waiting()) < 2;) {
              if (Date.now() > end) throw new Error("the two connects never waited");
              await new Promise((r) => setTimeout(r, 50));
            }
          } finally {
            await lock.rollback();
          }
          const answers = await Promise.all(running);
          return answers.map((r) => [r.status, r.data.code]).sort();
        }
        type Answer = { status: number; data: { code?: string } };
        /** What Google answers for a login that belongs to nobody yet. */
        async function answerFor(email: string) {
          const subject = await googleAnswers(email);
          const answer = await (
            Base as { validateCallback: () => Promise<object> }
          ).validateCallback();
          const [login] = await getContainer()
            .resolve(Modules.AUTH)
            .listProviderIdentities({ provider: "google", entity_id: subject });
          return { answer, identity: login!.auth_identity_id! };
        }

        it("two Google accounts connected at once: one is connected, the other is refused", async () => {
          const { customer, headers } = await signedIn("01312345678", "twice@example.test");
          const one = await answerFor("twice@example.test");
          const two = await answerFor("twice-other@example.test");
          jest
            .spyOn(Base as never, "validateCallback" as never)
            .mockResolvedValueOnce(one.answer as never)
            .mockResolvedValueOnce(two.answer as never);
          const { grant } = (await grantFor(headers)).data;
          expect(
            await bothAtOnce("customer", customer.id, () => [
              connect(headers, grant),
              connect(headers, grant),
            ]),
          ).toEqual([
            [200, undefined],
            [409, "already_connected"],
          ]);
          const linked = await getContainer()
            .resolve(Modules.AUTH)
            .listAuthIdentities({ id: [one.identity, two.identity] });
          expect(linked.filter((a) => a.app_metadata?.customer_id === customer.id)).toHaveLength(1);
        });

        it("one Google account connected by two customers at once: it belongs to one of them", async () => {
          const first = await signedIn("01312345671", "first@example.test");
          const second = await signedIn("01312345672", "second@example.test");
          const { answer, identity } = await answerFor("shared@example.test");
          jest.spyOn(Base as never, "validateCallback" as never).mockResolvedValue(answer as never);
          const grants = [
            (await grantFor(first.headers)).data.grant,
            (await grantFor(second.headers)).data.grant,
          ];
          expect(
            await bothAtOnce("auth_identity", identity, () => [
              connect(first.headers, grants[0]),
              connect(second.headers, grants[1]),
            ]),
          ).toEqual([
            [200, undefined],
            [409, "linked_elsewhere"],
          ]);
          const google = await Promise.all(
            [first, second].map(async (c) => (await logins(c.headers)).google),
          );
          expect(google.sort()).toEqual([false, true]);
        });

        it("a refused Google answer connects nothing", async () => {
          const { headers } = await signedIn("01912345678", "x@example.test");
          jest
            .spyOn(Base as never, "validateCallback" as never)
            .mockResolvedValue({ success: false, error: "No state provided" } as never);
          expect((await connect(headers)).status).toBe(401);
        });

        it("disconnect: allowed while a password remains, refused for the last way in", async () => {
          const { headers } = await signedIn("01612345678", "d@example.test");
          await googleAnswers("d@example.test");
          await connect(headers);
          const del = await api.delete("/store/customers/me/google", { headers, ...ok });
          expect(del.status).toBe(200);
          expect(await logins(headers)).toEqual({ password: true, google: false });

          // An account made with Google has no password: Google is its only way in.
          const token = await googleToken("only@example.test");
          await finish(token);
          const refreshed = await api.post(
            "/auth/token/refresh",
            {},
            { headers: bearer(token), ...ok },
          );
          const googleOnly = { ...store, ...bearer(refreshed.data.token) };
          const last = await api.delete("/store/customers/me/google", {
            headers: googleOnly,
            ...ok,
          });
          expect(last.status).toBe(409);
          expect(last.data.code).toBe("last_login");
          expect(await logins(googleOnly)).toEqual({ password: false, google: true });
        });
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
        // Google's `code` holds a "/", sent encoded in the query: it reaches the provider the same.
        const code = encodeURIComponent("4/0Ab_x");
        const google = await api.post(
          `/auth/customer/google/callback?code=${code}&state=unknown`,
          {},
          ok,
        );
        expect([google.status, google.data]).toEqual([res.status, res.data]);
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
  },
});
