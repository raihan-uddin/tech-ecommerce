import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import {
  pruneUnfinishedSignups,
  UNFINISHED_SIGNUP_DAYS,
} from "../../src/jobs/prune-unfinished-signups";
import { BREVO_API } from "../../src/lib/email/brevo";
import { adminAccountEmailGuard } from "../../src/lib/phonepass";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { PHONEPASS, WRONG_CREDENTIALS } from "../../src/modules/auth-phonepass/policy";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PASSWORD = "camera-1234";
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

// Brevo is mocked: no email leaves the test. Other fetch calls pass through.
const realFetch = global.fetch;
let sent: { to: string; subject: string; text: string }[] = [];

async function configureEmail(container: MedusaContainer) {
  const { settings, secrets } = prepareValues("email", CONNECTORS.email!, {
    provider: "brevo",
    mode: "sandbox",
    api_key: "test-api-key-0000000000000000-ABCD",
    from_email: "shop@example.test",
    from_name: "Test Shop",
  });
  await updateConnectorWorkflow(container).run({
    input: { slug: "email", actor: { user_id: null, role: null }, settings, secrets },
  });
}

/** The reset route answers before it sends; wait for the mocked Brevo call. */
async function waitForEmails(n: number, timeoutMs = 5000) {
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    if (sent.length >= n) return sent;
    await new Promise((r) => setTimeout(r, 50));
  }
  return sent;
}

const tokenIn = (text: string) =>
  new URL(text.match(/https?:\/\/\S+/)![0]).searchParams.get("token")!;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("phonepass customer auth (#213)", () => {
      let store: Record<string, string>;

      beforeEach(async () => {
        resetRateLimits();
        sent = [];
        const seeded = await seedStore(getContainer(), client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
          if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
          const body = JSON.parse(String(init!.body));
          // Registration's confirm-your-email link (issue 1588, email-confirmation.spec.ts) is
          // not one of the emails counted here.
          if (!body.tags?.includes("customer-email-confirm")) {
            sent.push({ to: body.to[0].email, subject: body.subject, text: body.textContent });
          }
          return new Response(JSON.stringify({ messageId: `<m${sent.length}@test>` }), {
            status: 201,
            headers: { "content-type": "application/json" },
          });
        });
      });

      afterEach(() => jest.restoreAllMocks());

      /** Register + create the customer, as the storefront does. */
      async function signUp(phone: string, email?: string, password = PASSWORD) {
        const reg = await api.post(
          "/auth/customer/phonepass/register",
          { phone, password, ...(email && { email }) },
          ok,
        );
        expect(`${reg.status} ${JSON.stringify(reg.data)}`).toMatch(/^200 /);
        const created = await api.post(
          "/store/customers",
          { first_name: "Rahim", last_name: "Uddin", ...(email && { email }) },
          { headers: { ...store, ...bearer(reg.data.token) }, ...ok },
        );
        expect(`${created.status} ${JSON.stringify(created.data)}`).toMatch(/^200 /);
        return created.data.customer as { id: string; phone: string; email: string | null };
      }

      const login = (identifier: string, password = PASSWORD) =>
        api.post("/auth/customer/phonepass", { identifier, password }, ok);

      /**
       * A registration token for a non-phonepass login (social login later). Customer emailpass
       * is off over HTTP, so the identity is made in-process.
       */
      async function otherLogin(email: string) {
        const container = getContainer();
        const { authIdentity } = await container
          .resolve(Modules.AUTH)
          .register("emailpass", { body: { email, password: PASSWORD } });
        const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
        return generateJwtToken(
          {
            actor_id: "",
            actor_type: "customer",
            auth_identity_id: authIdentity!.id,
            app_metadata: {},
            user_metadata: {},
          },
          { secret: http.jwtSecret, expiresIn: "1h" },
        );
      }

      describe("register", () => {
        it("normalises the number and makes it the customer's phone", async () => {
          const customer = await signUp("+880 1712-345678", "rahim@example.test");
          expect(customer.phone).toBe("01712345678");
        });

        it("creates an account with no email (core requires one; phone-only is the norm here)", async () => {
          const customer = await signUp("01912345678");
          expect(customer.phone).toBe("01912345678");
          expect(customer.email).toBeNull();
        });

        it("refuses a number that already has an account, in every format (409 phone_taken)", async () => {
          await signUp("01712345678");
          for (const phone of ["01712345678", "+8801712345678", "8801712345678", "০১৭১২৩৪৫৬৭৮"]) {
            const res = await api.post(
              "/auth/customer/phonepass/register",
              { phone, password: "another-pass-99" },
              ok,
            );
            expect(res.status).toBe(409);
            expect(res.data.code).toBe("phone_taken");
          }
        });

        it("refuses an email an account uses before any login is made (409 email_in_use, issue 2111)", async () => {
          await signUp("01712345678", "rahim@example.test");
          const refused = await api.post(
            "/auth/customer/phonepass/register",
            { phone: "01812345678", password: PASSWORD, email: " Rahim@Example.test" },
            ok,
          );
          expect(refused.status).toBe(409);
          expect(refused.data.code).toBe("email_in_use");
          // Nothing half-made: the number is free for another password and another email.
          const other = "another-pass-99";
          const customer = await signUp("01812345678", "karim@example.test", other);
          expect(customer.email).toBe("karim@example.test");
          expect((await login("01812345678", other)).status).toBe(200);
        });

        it("an email that only a guest order used is free for an account", async () => {
          await getContainer()
            .resolve(Modules.CUSTOMER)
            .createCustomers({ email: "guest@example.test", has_account: false });
          const customer = await signUp("01712345678", "guest@example.test");
          expect(customer.email).toBe("guest@example.test");
        });

        it("the email gets an account between the two calls: the customer call says so too (409)", async () => {
          const reg = await api.post(
            "/auth/customer/phonepass/register",
            { phone: "01812345678", password: PASSWORD, email: "rahim@example.test" },
            ok,
          );
          expect(reg.status).toBe(200);
          await signUp("01712345678", "rahim@example.test");
          const create = (email: string) =>
            api.post(
              "/store/customers",
              { first_name: "Karim", email },
              { headers: { ...store, ...bearer(reg.data.token) }, ...ok },
            );
          const refused = await create("Rahim@example.test");
          expect(refused.status).toBe(409);
          expect(refused.data.code).toBe("email_in_use");
          // The same registration goes on with another email.
          const made = await create("karim@example.test");
          expect(made.status).toBe(200);
          expect(made.data.customer.phone).toBe("01812345678");
        });

        it("refuses a weak password and a number that is not a BD mobile (400)", async () => {
          for (const body of [
            { phone: "01712345678", password: "short1" },
            { phone: "01712345678", password: "no-digits-here" },
            { phone: "01212345678", password: PASSWORD },
            { phone: "12345", password: PASSWORD },
          ]) {
            const res = await api.post("/auth/customer/phonepass/register", body, ok);
            expect(res.status).toBe(400);
          }
        });

        it("customer emailpass is switched off over HTTP", async () => {
          const res = await api.post(
            "/auth/customer/emailpass/register",
            { email: "other@example.test", password: PASSWORD },
            ok,
          );
          expect(res.status).not.toBe(200);
          expect(res.data.token).toBeUndefined();
        });

        it("refuses the same number on a non-phonepass account (409), allows a free one", async () => {
          await signUp("01712345678");
          const token = await otherLogin("other@example.test");
          const res = await api.post(
            "/store/customers",
            { email: "other@example.test", phone: "+8801712345678" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(res.status).toBe(409);
          expect(res.data.code).toBe("phone_taken");

          // A free number is fine; such accounts still go through core's route.
          const free = await api.post(
            "/store/customers",
            { email: "other@example.test", phone: "+8801912345678" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(free.status).toBe(200);
          expect(free.data.customer).toMatchObject({
            email: "other@example.test",
            phone: "01912345678",
          });
        });

        it("refuses a phonepass registration for a number another customer already has (409)", async () => {
          const token = await otherLogin("other@example.test");
          const created = await api.post(
            "/store/customers",
            { email: "other@example.test", phone: "01712345678" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(created.status).toBe(200);
          const reg = await api.post(
            "/auth/customer/phonepass/register",
            { phone: "+8801712345678", password: PASSWORD },
            ok,
          );
          expect(reg.status).toBe(409);
          expect(reg.data.code).toBe("phone_taken");
        });

        it("does not let a phonepass customer clear the phone that is their login (400)", async () => {
          await signUp("01712345678");
          const { data } = await login("01712345678");
          for (const phone of [null, ""]) {
            const res = await api.post(
              "/store/customers/me",
              { phone },
              { headers: { ...store, ...bearer(data.token) }, ...ok },
            );
            expect(res.status).toBe(400);
          }
        });

        it("does not let a phonepass customer change the phone that is their login", async () => {
          await signUp("01712345678");
          const { data } = await login("01712345678");
          const res = await api.post(
            "/store/customers/me",
            { phone: "01812345678" },
            { headers: { ...store, ...bearer(data.token) }, ...ok },
          );
          expect(res.status).toBe(400);
        });
      });

      describe("limit on POST /store/customers (issue 2164)", () => {
        const from = (ip: string) => ({ "x-forwarded-for": ip });
        const register = async (phone: string, ip: string) => {
          const reg = await api.post(
            "/auth/customer/phonepass/register",
            { phone, password: PASSWORD },
            { headers: from(ip), ...ok },
          );
          expect(reg.status).toBe(200);
          return reg.data.token as string;
        };
        /** A creation that fails: the email belongs to an account. */
        const create = (token: string, ip: string, email = "taken@example.test") =>
          api.post(
            "/store/customers",
            { first_name: "Karim", email },
            { headers: { ...store, ...bearer(token), ...from(ip) }, ...ok },
          );

        beforeEach(async () => {
          await signUp("01712345678", "taken@example.test");
        });

        it("10 per login in 15 minutes, failed ones too, from any address; then 429", async () => {
          const token = await register("01812345678", "203.0.113.1");
          for (let i = 0; i < 10; i++) {
            const res = await create(token, `203.0.113.${10 + i}`);
            expect([200, 429]).not.toContain(res.status);
          }
          const over = await create(token, "203.0.113.99", "free@example.test");
          expect(over.status).toBe(429);
          expect(over.headers["retry-after"]).toBeTruthy();
          // Another login is not touched: a normal sign-up goes through.
          await signUp("01912345678", "karim@example.test");
        });

        it("20 per address in 15 minutes over several logins; another address passes", async () => {
          const tokens = [
            await register("01812345678", "203.0.113.1"),
            await register("01912345678", "203.0.113.2"),
            await register("01612345678", "203.0.113.3"),
          ];
          for (let i = 0; i < 20; i++) {
            expect((await create(tokens[i % 3]!, "203.0.113.50")).status).not.toBe(429);
          }
          expect((await create(tokens[0]!, "203.0.113.50")).status).toBe(429);
          const elsewhere = await create(tokens[2]!, "203.0.113.51", "free@example.test");
          expect(elsewhere.status).toBe(200);
        });

        it("a request without a login is refused before it is counted", async () => {
          for (let i = 0; i < 21; i++) {
            const res = await api.post(
              "/store/customers",
              { first_name: "Karim" },
              { headers: { ...store, ...from("203.0.113.60") }, ...ok },
            );
            expect(res.status).toBe(401);
          }
        });
      });

      describe("unfinished sign-ups (issue 2164)", () => {
        const DAY = 86_400_000;
        const pg = () =>
          getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
            raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: { id: string }[] }>;
          };
        const register = (phone: string, password = PASSWORD) =>
          api.post("/auth/customer/phonepass/register", { phone, password }, ok);
        /** Makes every login look `days` old. */
        const age = (days: number) =>
          pg().raw(`update auth_identity set created_at = ?`, [new Date(Date.now() - days * DAY)]);
        /** The logins that exist: phone logins, or with `all` those of every provider. */
        const logins = async (all = false) =>
          (
            await getContainer()
              .resolve(Modules.AUTH)
              .listProviderIdentities(all ? {} : { provider: PHONEPASS }, { select: ["entity_id"] })
          )
            .map((p) => p.entity_id)
            .sort();

        it("a phone login without an account goes after a day; the number signs up again", async () => {
          expect((await register("01712345678")).status).toBe(200);
          await age(UNFINISHED_SIGNUP_DAYS + 1);
          expect((await register("01812345678")).status).toBe(200);
          const other = `${PASSWORD}-other`;
          // While the login is there, another password neither gets in nor replaces the first.
          expect((await register("01712345678", other)).status).toBe(409);
          expect((await register("01712345678")).status).toBe(200);

          expect(await pruneUnfinishedSignups(getContainer())).toBe(1);
          // The one made today stays.
          expect(await logins()).toEqual(["01812345678"]);
          const customer = await signUp("01712345678", undefined, other);
          expect(customer.phone).toBe("01712345678");
          expect((await login("01712345678", other)).status).toBe(200);
          // Nothing left to do on a second run.
          expect(await pruneUnfinishedSignups(getContainer())).toBe(0);
        });

        it("in batches: all of them go, a few at a time", async () => {
          for (const phone of ["01712345678", "01812345678", "01912345678"]) {
            expect((await register(phone)).status).toBe(200);
          }
          await age(3);
          expect(await pruneUnfinishedSignups(getContainer(), new Date(), 2)).toBe(3);
          expect(await logins()).toEqual([]);
        });

        it("a sign-up finished between two runs keeps its login", async () => {
          expect((await register("01712345678")).status).toBe(200);
          expect(await pruneUnfinishedSignups(getContainer())).toBe(0);
          await age(UNFINISHED_SIGNUP_DAYS + 1);
          // The same number and password go on, days later: the account is made.
          await signUp("01712345678");
          expect(await pruneUnfinishedSignups(getContainer())).toBe(0);
          expect(await logins()).toEqual(["01712345678"]);
          expect((await login("01712345678")).status).toBe(200);
        });

        it("never a login with an account, a staff user or another way to sign in", async () => {
          const auth = getContainer().resolve(Modules.AUTH);
          await signUp("01712345678", "rahim@example.test");
          // A staff user's login, and one of another provider that nobody finished.
          await auth.createAuthIdentities([
            {
              provider_identities: [{ provider: PHONEPASS, entity_id: "01812345678" }],
              app_metadata: { user_id: "user_staff" },
            },
            { provider_identities: [{ provider: "emailpass", entity_id: "staff@example.test" }] },
            // A phone login with a Google login attached.
            {
              provider_identities: [
                { provider: PHONEPASS, entity_id: "01912345678" },
                { provider: "google", entity_id: "google-sub-1" },
              ],
            },
          ]);
          const before = await logins(true);
          expect(before).toHaveLength(5);
          await age(30);
          expect(await pruneUnfinishedSignups(getContainer())).toBe(0);
          expect(await logins(true)).toEqual(before);
          expect((await login("01712345678")).status).toBe(200);
        });
      });

      describe("login", () => {
        it("works with the phone in any format or the email, like emailpass for /store/customers/me", async () => {
          const customer = await signUp("01712345678", "rahim@example.test");
          for (const identifier of ["01712345678", "+8801712345678", "RAHIM@example.test"]) {
            const res = await login(identifier);
            expect(res.status).toBe(200);
            const me = await api.get("/store/customers/me", {
              headers: { ...store, ...bearer(res.data.token) },
              ...ok,
            });
            expect(me.status).toBe(200);
            expect(me.data.customer.id).toBe(customer.id);
          }
        });

        it("exchanges the token for a session cookie (POST /auth/session)", async () => {
          await signUp("01712345678");
          const { data } = await login("01712345678");
          const session = await api.post(
            "/auth/session",
            {},
            { headers: bearer(data.token), ...ok },
          );
          expect(session.status).toBe(200);
          const cookie = String(session.headers["set-cookie"]).split(";")[0]!;
          const me = await api.get("/store/customers/me", { headers: { ...store, cookie }, ...ok });
          expect(me.status).toBe(200);
          expect(me.data.customer.phone).toBe("01712345678");
        });

        it("gives one generic message for a wrong password, an unknown number or an unknown email", async () => {
          await signUp("01712345678", "rahim@example.test");
          for (const [identifier, password] of [
            ["01712345678", "wrong-pass-123"],
            ["01812345678", PASSWORD],
            ["nobody@example.test", PASSWORD],
            ["not a number", PASSWORD],
          ]) {
            const res = await login(identifier!, password);
            expect(res.status).toBe(401);
            expect(res.data.message).toBe(WRONG_CREDENTIALS);
          }
        });

        it("blocks an identifier after 5 failed logins (429), and successful logins do not count", async () => {
          await signUp("01712345678");
          for (let i = 0; i < 6; i++) expect((await login("01712345678")).status).toBe(200);
          for (let i = 0; i < 5; i++) {
            expect((await login("01712345678", "wrong-pass-123")).status).toBe(401);
          }
          // Same number in another format, right password: still blocked.
          const blocked = await login("+8801712345678");
          expect(blocked.status).toBe(429);
          expect(blocked.headers["retry-after"]).toBe("900");
        });

        it("counts failures on the number and on its email together (5 in all)", async () => {
          await signUp("01712345678", "rahim@example.test");
          for (const identifier of [
            "01712345678",
            "01712345678",
            "01712345678",
            "rahim@example.test",
            "rahim@example.test",
          ]) {
            expect((await login(identifier, "wrong-pass-123")).status).toBe(401);
          }
          expect((await login("rahim@example.test")).status).toBe(429);
          expect((await login("01712345678")).status).toBe(429);
        });

        it("refuses a login by GET with a JSON body (405), for phonepass and emailpass", async () => {
          await signUp("01712345678");
          for (const provider of ["phonepass", "emailpass"]) {
            const res = await api.get(`/auth/customer/${provider}`, {
              data: { identifier: "01712345678", email: "a@example.test", password: PASSWORD },
              ...ok,
            });
            expect(res.status).toBe(405);
            expect(res.data.token).toBeUndefined();
          }
        });

        it("validates the body (400)", async () => {
          const res = await api.post("/auth/customer/phonepass", { identifier: "01712345678" }, ok);
          expect(res.status).toBe(400);
        });
      });

      describe("password reset", () => {
        it("emails a 30-minute link once; it changes the password and older tokens stop working", async () => {
          await configureEmail(getContainer());
          await signUp("01712345678", "rahim@example.test");
          const before = (await login("01712345678")).data.token as string;
          // Core compares whole seconds (token iat vs password change): change it a second later.
          await new Promise((r) => setTimeout(r, 1100));

          const res = await api.post(
            "/auth/customer/phonepass/reset-password",
            { identifier: "+8801712345678", locale: "bn" },
            ok,
          );
          expect(res.status).toBe(201);
          const [email] = await waitForEmails(1);
          expect(email!.to).toBe("rahim@example.test");
          expect(email!.text).toContain("/bn/account/reset-password?token=");
          expect(email!.text).toContain("30");
          const token = tokenIn(email!.text);

          const update = await api.post(
            "/auth/customer/phonepass/update",
            { token, password: "new-password-42" },
            ok,
          );
          expect(update.status).toBe(200);
          expect((await login("01712345678")).status).toBe(401);
          expect((await login("rahim@example.test", "new-password-42")).status).toBe(200);

          // Single use.
          const again = await api.post(
            "/auth/customer/phonepass/update",
            { token, password: "third-password-7" },
            ok,
          );
          expect(again.status).toBe(401);

          // Tokens issued before the change cannot be refreshed (core checks this on refresh only,
          // as for emailpass; they still work until they expire).
          const refresh = await api.post(
            "/auth/token/refresh",
            {},
            { headers: bearer(before), ...ok },
          );
          expect(refresh.status).toBe(401);
        });

        it("a reset signs out the customer's other logins too, e.g. a Google session (issue 1557)", async () => {
          await configureEmail(getContainer());
          const customer = await signUp("01712345679", "googler@example.test");
          // The customer also signs in with Google, and has a session from it.
          const container = getContainer();
          const auth = container.resolve(Modules.AUTH);
          const google = await auth.createAuthIdentities({
            app_metadata: { customer_id: customer.id },
            provider_identities: [{ provider: "google", entity_id: "google-sub-reset" }],
          });
          const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
          const googleSession = generateJwtToken(
            {
              actor_id: customer.id,
              actor_type: "customer",
              auth_identity_id: google.id,
              auth_provider: "google",
              app_metadata: { customer_id: customer.id },
              user_metadata: {},
            },
            { secret: http.jwtSecret, expiresIn: "1h" },
          );
          const me = () =>
            api.get("/store/customers/me", {
              headers: { ...store, ...bearer(googleSession) },
              ...ok,
            });
          expect((await me()).status).toBe(200);

          await api.post(
            "/auth/customer/phonepass/reset-password",
            { identifier: "01712345679" },
            ok,
          );
          const [email] = await waitForEmails(1);
          const update = await api.post(
            "/auth/customer/phonepass/update",
            { token: tokenIn(email!.text), password: ["t", "reset", "Z9"].join("-") },
            ok,
          );
          expect(update.status).toBe(200);
          // Signed out right after the answer is sent (a few milliseconds).
          let status = 200;
          for (const end = Date.now() + 3000; status !== 401 && Date.now() < end;) {
            status = (await me()).status;
            if (status !== 401) await new Promise((r) => setTimeout(r, 50));
          }
          expect(status).toBe(401);
          const refresh = await api.post(
            "/auth/token/refresh",
            {},
            { headers: bearer(googleSession), ...ok },
          );
          expect(refresh.status).toBe(401);
        });

        it("answers 201 the same for an unknown account and a phone-only account, and sends nothing", async () => {
          await configureEmail(getContainer());
          await signUp("01712345678");
          for (const identifier of ["01712345678", "01812345678", "nobody@example.test"]) {
            const res = await api.post(
              "/auth/customer/phonepass/reset-password",
              { identifier },
              ok,
            );
            expect(res.status).toBe(201);
          }
          await new Promise((r) => setTimeout(r, 500));
          expect(sent).toHaveLength(0);
        });

        it("a new link makes the older one stop working", async () => {
          await configureEmail(getContainer());
          await signUp("01712345678", "rahim@example.test");
          for (let i = 0; i < 2; i++) {
            await api.post(
              "/auth/customer/phonepass/reset-password",
              { identifier: "01712345678" },
              ok,
            );
            await waitForEmails(i + 1);
          }
          const [first, second] = sent.map((e) => tokenIn(e.text));
          const old = await api.post(
            "/auth/customer/phonepass/update",
            { token: first, password: "new-password-42" },
            ok,
          );
          expect(old.status).toBe(401);
          const latest = await api.post(
            "/auth/customer/phonepass/update",
            { token: second, password: "new-password-42" },
            ok,
          );
          expect(latest.status).toBe(200);
        });

        it("sends no link in production when STOREFRONT_URL is missing (fail closed)", async () => {
          await configureEmail(getContainer());
          await signUp("01712345678", "rahim@example.test");
          const env = { node: process.env.NODE_ENV, url: process.env.STOREFRONT_URL };
          process.env.NODE_ENV = "production";
          delete process.env.STOREFRONT_URL;
          try {
            const res = await api.post(
              "/auth/customer/phonepass/reset-password",
              { identifier: "01712345678" },
              ok,
            );
            expect(res.status).toBe(201);
            await new Promise((r) => setTimeout(r, 500));
            expect(sent).toHaveLength(0);
          } finally {
            process.env.NODE_ENV = env.node;
            if (env.url !== undefined) process.env.STOREFRONT_URL = env.url;
          }
        });

        it("the email of a customer with an account stays as it is in the admin; the refusal is audited", async () => {
          const container = getContainer();
          await seedRoles(container);
          const customers = container.resolve(Modules.CUSTOMER);
          const phoneOnly = await signUp("01712345678");
          const withEmail = await signUp("01812345678", "rahim@example.test");
          const edit = (id: string, body: object, headers: object) =>
            api.post(`/admin/customers/${id}`, body, { headers, ...ok });

          const warehouse = await staffUser(container, "warehouse_stock");
          expect(
            (await edit(phoneOnly.id, { email: "new@example.test" }, warehouse.headers)).status,
          ).toBe(403);

          const changed = /^The email was not changed: .* only the customer can change it/;
          const refused: [string, unknown, RegExp][] = [
            [
              phoneOnly.id,
              "new@example.test",
              /^The email was not added: .*the Owner uses the card/,
            ],
            [withEmail.id, "new@example.test", changed],
            [withEmail.id, "Rahim@example.test", changed],
            [withEmail.id, null, changed],
          ];
          for (const role of ["owner", "manager", "order_manager", "sales_showroom"]) {
            const { headers } = await staffUser(container, role);
            for (const [id, email, message] of refused) {
              // Another field in the same request does not carry it through, or get saved.
              const res = await edit(id, { first_name: "Karim", email }, headers);
              expect([role, email, res.status, res.data.code]).toEqual([
                role,
                email,
                400,
                "account_email",
              ]);
              expect(res.data.message).toMatch(message);
            }
            // Other fields, and the email as it is, go through.
            expect((await edit(phoneOnly.id, { last_name: role }, headers)).status).toBe(200);
            const same = { email: "rahim@example.test", last_name: role };
            expect((await edit(withEmail.id, same, headers)).status).toBe(200);
          }
          expect(await customers.retrieveCustomer(phoneOnly.id)).toMatchObject({ email: null });
          const kept = await customers.retrieveCustomer(withEmail.id);
          expect(kept).toMatchObject({ email: "rahim@example.test", last_name: "sales_showroom" });
          expect(kept.first_name).not.toBe("Karim");

          const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          const entries = await audit.listAuditEntries({ action: "customer.email_edit_refused" });
          expect(entries).toHaveLength(16);
          expect(JSON.stringify(entries)).not.toMatch(/(new|rahim)@example\.test/i);
        });

        it("an account's email sent back unchanged is left out of the save", async () => {
          const scope = getContainer();
          const { id } = await signUp("01712345678", "rahim@example.test");
          const guest = await scope
            .resolve(Modules.CUSTOMER)
            .createCustomers({ email: "guest@example.test" });
          const saved = async (customer: string, email: string) => {
            const req = {
              scope,
              params: { id: customer },
              body: { email, first_name: "Karim" },
              validatedBody: { email, first_name: "Karim" },
            };
            const next = jest.fn();
            await adminAccountEmailGuard(req as never, {} as never, next);
            expect(next).toHaveBeenCalledTimes(1);
            return [req.body, req.validatedBody];
          };
          const name = { first_name: "Karim" };
          expect(await saved(id, "rahim@example.test")).toEqual([name, name]);
          const all = { ...name, email: "guest@example.test" };
          expect(await saved(guest.id, "guest@example.test")).toEqual([all, all]);
        });

        it("a guest customer's email stays editable, also when an account has the same address", async () => {
          const container = getContainer();
          await seedRoles(container);
          await signUp("01712345678", "rahim@example.test");
          const { headers } = await staffUser(container, "sales_showroom");
          const made = await api.post(
            "/admin/customers",
            { email: "guest@example.test" },
            { headers, ...ok },
          );
          expect(made.status).toBe(200);
          const guest = `/admin/customers/${made.data.customer.id}`;
          for (const email of ["other@example.test", "rahim@example.test"]) {
            const res = await api.post(guest, { email }, { headers, ...ok });
            expect([res.status, res.data.customer.email]).toEqual([200, email]);
          }
          expect(made.data.customer.has_account).toBe(false);

          // The account is still the one that signs in with the address.
          expect((await login("rahim@example.test")).status).toBe(200);
        });

        it("staff cannot change or clear a phonepass customer's phone; refusal is audited, login intact (issue 778)", async () => {
          const container = getContainer();
          await seedRoles(container);
          const customer = await signUp("01712345678");
          const showroom = await staffUser(container, "sales_showroom");
          const edit = (body: object) =>
            api.post(`/admin/customers/${customer.id}`, body, { headers: showroom.headers, ...ok });

          for (const phone of ["01812345678", "+880 1812-345678", "", null]) {
            const res = await edit({ phone });
            expect([phone, res.status, res.data.code]).toEqual([
              phone,
              400,
              "phonepass_login_phone",
            ]);
          }
          // The same number in another format, or other fields, still go through.
          expect((await edit({ phone: "+8801712345678" })).status).toBe(200);
          expect((await edit({ first_name: "Karim" })).status).toBe(200);

          const kept = await container.resolve(Modules.CUSTOMER).retrieveCustomer(customer.id);
          expect(kept.phone).toBe("01712345678");
          expect((await login("01712345678")).status).toBe(200);
          expect((await login("01812345678")).status).toBe(401);

          const audit = container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          const entries = (await audit.listAuditEntries({
            action: "customer.phone_edit_refused",
            entity_id: customer.id,
          })) as { after: unknown }[];
          expect(entries).toHaveLength(4);
          expect(JSON.stringify(entries[0]!.after)).not.toMatch(/1812-?345678/);

          // A customer without a phonepass login keeps the old behaviour.
          const other = await api.post(
            "/admin/customers",
            { email: "x@example.test", phone: "01612345678" },
            { headers: (await staffUser(container, "owner")).headers, ...ok },
          );
          const moved = await api.post(
            `/admin/customers/${other.data.customer.id}`,
            { phone: "01512345678" },
            { headers: showroom.headers, ...ok },
          );
          expect(moved.status).toBe(200);
        });

        it("refuses a weak new password (400) and an expired or session token (401)", async () => {
          await signUp("01712345678", "rahim@example.test");
          const weak = await api.post(
            "/auth/customer/phonepass/update",
            { token: "x", password: "short" },
            ok,
          );
          expect(weak.status).toBe(400);

          const session = (await login("01712345678")).data.token as string;
          const notReset = await api.post(
            "/auth/customer/phonepass/update",
            { token: session, password: "new-password-42" },
            ok,
          );
          expect(notReset.status).toBe(401);

          const container = getContainer();
          const { jti } = await container.resolve(Modules.AUTH).createPasswordResetToken({
            provider: PHONEPASS,
            entity_id: "01712345678",
            ttl_seconds: 1,
          });
          const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
          const expired = generateJwtToken(
            {
              entity_id: "01712345678",
              provider: PHONEPASS,
              actor_type: "customer",
              purpose: "reset",
            },
            {
              secret: http.jwtSecret,
              expiresIn: "1s",
              jwtOptions: { ...http.jwtOptions, jwtid: jti },
            },
          );
          await new Promise((r) => setTimeout(r, 2100));
          const late = await api.post(
            "/auth/customer/phonepass/update",
            { token: expired, password: "new-password-42" },
            ok,
          );
          expect(late.status).toBe(401);
        });
      });
    });
  },
});
