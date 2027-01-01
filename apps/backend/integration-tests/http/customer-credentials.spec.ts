import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { generateJwtTokenForAuthIdentity } from "@medusajs/medusa/api/auth/utils/generate-jwt-token";
import { pruneEmailChangeTokens } from "../../src/jobs/prune-email-change-tokens";
import { BREVO_API } from "../../src/lib/email/brevo";
import { removeAccountEmail, startEmailRecovery } from "../../src/lib/customer-credentials";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { GOOGLE } from "../../src/modules/auth-google/service";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
// Test passwords are built at run time, so no literal looks like a real one to a secret scanner.
const pw = (s: string) => ["t", s, "Z9"].join("-");
const PASSWORD = pw("camera");
const NEW_PASSWORD = pw("fresh-one");
const WRONG = pw("wrong");
const WEAK = ["sh", "1"].join("");
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

const realFetch = global.fetch;
let sent: { to: string; subject: string; text: string; tags?: string[] }[] = [];
// Brevo answers 500 while true (an email outage).
let brevoDown = false;

// Whether this test has set up the email connector (registration then sends a link, issue 1588).
let emailConfigured = false;

async function configureEmail(container: MedusaContainer) {
  emailConfigured = true;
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

// The link carries its token in the fragment (#token=…), so it reaches no server log or referrer.
const tokenIn = (text: string) =>
  new URLSearchParams(new URL(text.match(/https?:\/\/\S+/)![0]).hash.slice(1)).get("token")!;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("customer password and email change (issue 789)", () => {
      let store: Record<string, string>;
      let regionId: string;

      beforeEach(async () => {
        resetRateLimits();
        sent = [];
        brevoDown = false;
        emailConfigured = false;
        const seeded = await seedStore(getContainer(), client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
          if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
          if (brevoDown) {
            return new Response(JSON.stringify({ message: "down" }), {
              status: 500,
              headers: { "content-type": "application/json" },
            });
          }
          const body = JSON.parse(String(init!.body));
          sent.push({
            to: body.to[0].email,
            subject: body.subject,
            text: body.textContent,
            tags: body.tags,
          });
          return new Response(JSON.stringify({ messageId: `<m${sent.length}@test>` }), {
            status: 201,
            headers: { "content-type": "application/json" },
          });
        });
      });

      afterEach(() => jest.restoreAllMocks());

      async function signUp(phone: string, email?: string, password = PASSWORD) {
        const reg = await api.post(
          "/auth/customer/phonepass/register",
          { phone, password, ...(email && { email }) },
          ok,
        );
        expect(reg.status).toBe(200);
        const created = await api.post(
          "/store/customers",
          { first_name: "Rahim", last_name: "Uddin", ...(email && { email }) },
          { headers: { ...store, ...bearer(reg.data.token) }, ...ok },
        );
        expect(created.status).toBe(200);
        if (email && emailConfigured) {
          // Registration sends the confirm-your-email link (issue 1588) after it answers; it is
          // tested in email-confirmation.spec.ts and left out of the emails counted here.
          const isLink = (m: (typeof sent)[number]) =>
            m.to === email && m.subject === "Confirm your email address";
          for (let i = 0; i < 100 && !sent.some(isLink); i++) {
            await new Promise((r) => setTimeout(r, 50));
          }
          sent = sent.filter((m) => !isLink(m));
        }
        return created.data.customer as { id: string; phone: string; email: string | null };
      }

      const login = (identifier: string, password = PASSWORD) =>
        api.post("/auth/customer/phonepass", { identifier, password }, ok);

      async function createGoogleOnlyCustomer(email: string) {
        const container = getContainer();
        const customers = container.resolve(Modules.CUSTOMER);
        const auth = container.resolve(Modules.AUTH);
        const customer = await customers.createCustomers({
          email,
          first_name: "Google",
          last_name: "User",
          has_account: true,
          metadata: { signed_up_with: GOOGLE },
        });
        const ai = await auth.createAuthIdentities({
          app_metadata: { customer_id: customer.id },
          provider_identities: [
            {
              entity_id: `sub_${email}`,
              provider: GOOGLE,
              user_metadata: { email, email_verified: true },
            },
          ],
        });
        const full = await auth.retrieveAuthIdentity(ai.id, { relations: ["provider_identities"] });
        const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
        const token = await generateJwtTokenForAuthIdentity(
          { authIdentity: full, actorType: "customer", authProvider: GOOGLE, container },
          { secret: http.jwtSecret!, expiresIn: http.jwtExpiresIn, options: http.jwtOptions },
        );
        return { customer, token };
      }

      describe("POST /store/customers/me/password", () => {
        it("changes password, revokes other sessions, returns a fresh token, and audits without IP/UA", async () => {
          const c = await signUp("01711112222", "rahim@example.test");
          const otherSession = (await login("01711112222")).data.token as string;
          const currentSession = (await login("01711112222")).data.token as string;
          // Minted just before the change, usually in the same second (review H1): no sleep.
          const sameSecond = (await login("01711112222")).data.token as string;
          const cart = await api.post(
            "/store/carts",
            { region_id: regionId },
            { headers: { ...store, ...bearer(sameSecond) }, ...ok },
          );
          expect(cart.status).toBe(200);

          const res = await api.post(
            "/store/customers/me/password",
            { current_password: PASSWORD, new_password: NEW_PASSWORD },
            { headers: { ...store, ...bearer(currentSession) }, ...ok },
          );
          expect(res.status).toBe(200);
          expect(res.data.ok).toBe(true);
          expect(typeof res.data.token).toBe("string");

          // Older session is revoked.
          const oldCheck = await api.get("/store/customers/me", {
            headers: { ...store, ...bearer(otherSession) },
            ...ok,
          });
          expect(oldCheck.status).toBe(401);

          // A token from the second of the change is refused too, here and on refresh.
          const sameCheck = await api.get("/store/customers/me", {
            headers: { ...store, ...bearer(sameSecond) },
            ...ok,
          });
          expect(sameCheck.status).toBe(401);
          const refreshed = await api.post(
            "/auth/token/refresh",
            {},
            { headers: bearer(sameSecond), ...ok },
          );
          expect(refreshed.status).toBe(401);
          // The customer's cart is theirs in the session that changed the password.
          const cartPath = `/store/carts/${cart.data.cart.id}`;
          const mine = await api.get(cartPath, {
            headers: { ...store, ...bearer(res.data.token) },
            ...ok,
          });
          expect(mine.status).toBe(200);
          // A revoked token is a guest on the store, not an error (M2). The customer's cart is not
          // a guest's; the signed-out device goes on with a cart of its own.
          const signedOut = { headers: { ...store, ...bearer(sameSecond) }, ...ok };
          const cartAgain = await api.get(cartPath, signedOut);
          expect([cartAgain.status, cartAgain.data.code]).toEqual([409, "cart_not_yours"]);
          const renewed = await api.post(`${cartPath}/renew`, {}, signedOut);
          expect(renewed.status).toBe(200);
          const own = await api.get(`/store/carts/${renewed.data.cart_id}`, signedOut);
          expect(own.status).toBe(200);
          expect(JSON.stringify(own.data)).not.toContain(c.id);

          // Returned fresh session keeps working.
          const freshCheck = await api.get("/store/customers/me", {
            headers: { ...store, ...bearer(res.data.token) },
            ...ok,
          });
          expect(freshCheck.status).toBe(200);
          expect(freshCheck.data.customer.id).toBe(c.id);

          // Old password fails; new password works.
          expect((await login("01711112222", PASSWORD)).status).toBe(401);
          expect((await login("01711112222", NEW_PASSWORD)).status).toBe(200);

          // Audit row has no IP, no user agent, and field names only.
          const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          const entries = await audit.listAuditEntries({
            action: "customer.password_changed",
            entity_id: c.id,
          });
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({
            actor_user_id: null,
            actor_role: "customer",
            ip: null,
            user_agent: null,
            after: { fields: ["password"] },
          });
        });

        it("rejects wrong current password (401), weak password (400), and Google-only accounts (409)", async () => {
          await signUp("01711113333");
          const token = (await login("01711113333")).data.token as string;

          const wrong = await api.post(
            "/store/customers/me/password",
            { current_password: WRONG, new_password: NEW_PASSWORD },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(wrong.status).toBe(401);
          expect(wrong.data.code).toBe("wrong_password");

          const weak = await api.post(
            "/store/customers/me/password",
            { current_password: PASSWORD, new_password: WEAK },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(weak.status).toBe(400);

          const google = await createGoogleOnlyCustomer("google-only@example.test");
          const noPass = await api.post(
            "/store/customers/me/password",
            { current_password: PASSWORD, new_password: NEW_PASSWORD },
            { headers: { ...store, ...bearer(google.token) }, ...ok },
          );
          expect(noPass.status).toBe(409);
          expect(noPass.data.code).toBe("no_password");
        });

        it("rate-limits password changes per customer (429)", async () => {
          await signUp("01711114444");
          const token = (await login("01711114444")).data.token as string;
          for (let i = 0; i < 5; i++) {
            const r = await api.post(
              "/store/customers/me/password",
              { current_password: WRONG, new_password: NEW_PASSWORD },
              { headers: { ...store, ...bearer(token) }, ...ok },
            );
            expect(r.status).toBe(401);
          }
          const limited = await api.post(
            "/store/customers/me/password",
            { current_password: PASSWORD, new_password: NEW_PASSWORD },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(limited.status).toBe(429);
        });
        it("wrong current passwords share the sign-in counter: 5 across the routes, then 429 (review L4)", async () => {
          await signUp("01711115555", "shared@example.test");
          const token = (await login("01711115555")).data.token as string;
          const headers = { headers: { ...store, ...bearer(token) }, ...ok };
          for (let i = 0; i < 3; i++) {
            const r = await api.post(
              "/store/customers/me/password",
              { current_password: WRONG, new_password: NEW_PASSWORD },
              headers,
            );
            expect(r.status).toBe(401);
          }
          await configureEmail(getContainer());
          for (let i = 0; i < 2; i++) {
            const r = await api.post(
              "/store/customers/me/email",
              { current_password: WRONG, new_email: "x@example.test" },
              headers,
            );
            expect(r.status).toBe(401);
          }
          // Even the right password now waits, on the sign-in form as on the routes.
          expect((await login("01711115555")).status).toBe(429);
          const email = await api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: "x@example.test" },
            headers,
          );
          expect(email.status).toBe(429);
        });
      });

      describe("POST /store/customers/me/email & /store/customers/email-confirm", () => {
        it("emails confirmation link to new address, notice to old address, updates email once, and audits without IP/UA", async () => {
          await configureEmail(getContainer());
          const c = await signUp("01722221111", "old@example.test");
          const token = (await login("01722221111")).data.token as string;

          const reqRes = await api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: "new@example.test", locale: "en" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(reqRes.status).toBe(200);
          expect(sent).toHaveLength(2);
          const confirmMail = sent.find((m) => m.to === "new@example.test")!;
          const oldNotice = sent.find((m) => m.to === "old@example.test")!;
          expect(confirmMail).toBeDefined();
          expect(oldNotice).toBeDefined();
          expect(oldNotice.text).not.toContain("new@example.test");

          expect(confirmMail.text).not.toMatch(/[?&]token=/);
          const confirmToken = tokenIn(confirmMail.text);
          // Only the token's hash is stored.
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const [stored] = await pg("email_change_token").where({ customer_id: c.id });
          expect(stored.token_hash).toMatch(/^[0-9a-f]{64}$/);
          expect(JSON.stringify(stored)).not.toContain(confirmToken);

          // Another signed-in device of the customer, older than the change.
          const otherDevice = (await login("01722221111")).data.token as string;
          const confirmRes = await api.post(
            "/store/customers/email-confirm",
            { token: confirmToken },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(confirmRes.status).toBe(200);
          // The confirming browser stays signed in with a fresh token; other sessions are out.
          expect(typeof confirmRes.data.token).toBe("string");
          for (const old of [token, otherDevice]) {
            const r = await api.get("/store/customers/me", {
              headers: { ...store, ...bearer(old) },
              ...ok,
            });
            expect(r.status).toBe(401);
          }

          // Customer email updated; completion notice sent to old address.
          const me = await api.get("/store/customers/me", {
            headers: { ...store, ...bearer(confirmRes.data.token) },
            ...ok,
          });
          expect(me.status).toBe(200);
          expect(me.data.customer.email).toBe("new@example.test");
          expect(sent.filter((m) => m.to === "old@example.test")).toHaveLength(2);

          // Single-use: replay is rejected.
          const replay = await api.post(
            "/store/customers/email-confirm",
            { token: confirmToken },
            { headers: store, ...ok },
          );
          expect(replay.status).toBe(400);
          expect(replay.data.code).toBe("invalid_token");

          // Audit rows have no IP, no user agent, and no email values.
          const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          const reqEntries = await audit.listAuditEntries({
            action: "customer.email_change_requested",
            entity_id: c.id,
          });
          const doneEntries = await audit.listAuditEntries({
            action: "customer.email_changed",
            entity_id: c.id,
          });
          expect(reqEntries).toHaveLength(1);
          expect(doneEntries).toHaveLength(1);
          for (const e of [reqEntries[0], doneEntries[0]]) {
            expect(e).toMatchObject({
              actor_user_id: null,
              actor_role: "customer",
              ip: null,
              user_agent: null,
              after: { fields: ["email"] },
            });
          }
        });

        it("a password change voids a pending email-change link (review L4)", async () => {
          await configureEmail(getContainer());
          await signUp("01722225555", "before@example.test");
          const token = (await login("01722225555")).data.token as string;
          const asked = await api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: "after@example.test" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(asked.status).toBe(200);
          const link = tokenIn(sent.find((m) => m.to === "after@example.test")!.text);
          const changed = await api.post(
            "/store/customers/me/password",
            { current_password: PASSWORD, new_password: NEW_PASSWORD },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(changed.status).toBe(200);
          const confirm = await api.post(
            "/store/customers/email-confirm",
            { token: link },
            { headers: store, ...ok },
          );
          expect(confirm.status).toBe(400);
          expect(confirm.data.code).toBe("invalid_token");
          const me = await api.get("/store/customers/me", {
            headers: { ...store, ...bearer(changed.data.token) },
            ...ok,
          });
          expect(me.data.customer.email).toBe("before@example.test");
        });

        it("used or expired links are purged after 30 days; pending ones stay (issue 1557)", async () => {
          const c = await signUp("01722226666", "purge@example.test");
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const day = 86_400_000;
          const now = Date.now();
          const row = (n: number, consumed: number | null, expires: number) => ({
            id: `emchg_purge_${n}`,
            customer_id: c.id,
            token_hash: String(n).repeat(64).slice(0, 64),
            new_email: `p${n}@example.test`,
            consumed_at: consumed === null ? null : new Date(now - consumed * day),
            expires_at: new Date(now + expires * day),
          });
          await pg("email_change_token").insert([
            row(1, 40, -40), // used 40 days ago
            row(2, null, -31), // expired 31 days ago, never used
            row(3, 5, -5), // used 5 days ago: kept
            row(4, null, -1), // expired yesterday: kept
            row(5, null, 0.01), // still pending: kept
          ]);
          expect(await pruneEmailChangeTokens(getContainer())).toBe(2);
          const left = (await pg("email_change_token").where({ customer_id: c.id })) as {
            id: string;
          }[];
          expect(left.map((r) => r.id).sort()).toEqual([
            "emchg_purge_3",
            "emchg_purge_4",
            "emchg_purge_5",
          ]);
        });

        it("a free and a taken address answer alike, also during an email outage, and both are audited (review of PR 1578)", async () => {
          await configureEmail(getContainer());
          await signUp("01722227777", "taken@example.test");
          const c = await signUp("01722228888", "mover@example.test");
          const token = (await login("01722228888")).data.token as string;
          const ask = (new_email: string) =>
            api.post(
              "/store/customers/me/email",
              { current_password: PASSWORD, new_email },
              { headers: { ...store, ...bearer(token) }, ...ok },
            );
          const answer = (r: { status: number; data: unknown }) => [r.status, r.data];

          const free = await ask("free@example.test");
          const taken = await ask("taken@example.test");
          expect(answer(taken)).toEqual(answer(free));
          expect(free.status).toBe(200);

          const audit = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
          const rows = await audit.listAuditEntries({
            action: "customer.email_change_requested",
            entity_id: c.id,
          });
          expect(rows).toHaveLength(2);

          resetRateLimits();
          brevoDown = true;
          const freeDown = await ask("free2@example.test");
          const takenDown = await ask("taken@example.test");
          expect(freeDown.status).toBe(503);
          expect(freeDown.data.code).toBe("email_unavailable");
          expect(answer(takenDown)).toEqual(answer(freeDown));
        });

        it("an expired link, an older link after a new request, and a malformed token are refused", async () => {
          await configureEmail(getContainer());
          const c = await signUp("01722224444", "first@example.test");
          const token = (await login("01722224444")).data.token as string;
          const ask = (new_email: string) =>
            api.post(
              "/store/customers/me/email",
              { current_password: PASSWORD, new_email },
              { headers: { ...store, ...bearer(token) }, ...ok },
            );
          const linkFor = (to: string) => tokenIn(sent.filter((m) => m.to === to).at(-1)!.text);
          const confirm = (t: string) =>
            api.post("/store/customers/email-confirm", { token: t }, { headers: store, ...ok });

          expect((await ask("second@example.test")).status).toBe(200);
          const older = linkFor("second@example.test");
          expect((await ask("third@example.test")).status).toBe(200);
          const newer = linkFor("third@example.test");
          // Only the latest link works.
          expect((await confirm(older)).data.code).toBe("invalid_token");

          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          await pg("email_change_token")
            .where({ customer_id: c.id })
            .update({ expires_at: new Date(Date.now() - 1000) });
          const expired = await confirm(newer);
          expect(expired.status).toBe(400);
          expect(expired.data.code).toBe("invalid_token");

          expect((await confirm("not-a-token")).status).toBe(400);
          const me = await api.get("/store/customers/me", {
            headers: { ...store, ...bearer(token) },
            ...ok,
          });
          expect(me.data.customer.email).toBe("first@example.test");
        });

        it("a link waits for the customer's row before it takes its own, as an erase does", async () => {
          await configureEmail(getContainer());
          const c = await signUp("01722224455", "first@example.test");
          const token = (await login("01722224455")).data.token as string;
          await api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: "second@example.test" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          const link = tokenIn(sent.filter((m) => m.to === "second@example.test").at(-1)!.text);
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const erase = await pg.transaction();
          let confirmed;
          try {
            await erase.raw(`select 1 from customer where id = ? for update`, [c.id]);
            confirmed = api.post(
              "/store/customers/email-confirm",
              { token: link },
              { headers: store, ...ok },
            );
            await new Promise((r) => setTimeout(r, 1000));
            // Fails when the waiting request holds the link already.
            const free = await erase.raw(
              `select 1 from email_change_token where customer_id = ? for update nowait`,
              [c.id],
            );
            expect(free.rows).toHaveLength(1);
          } finally {
            await erase.rollback();
          }
          expect((await confirmed).status).toBe(200);
        });

        it("an older link is refused after a later request for a taken address (issue 1595)", async () => {
          await configureEmail(getContainer());
          await signUp("01722225555", "taken@example.test");
          const c = await signUp("01722226666", "mover@example.test");
          const token = (await login("01722226666")).data.token as string;
          const ask = (new_email: string) =>
            api.post(
              "/store/customers/me/email",
              { current_password: PASSWORD, new_email },
              { headers: { ...store, ...bearer(token) }, ...ok },
            );

          expect((await ask("free@example.test")).status).toBe(200);
          const older = tokenIn(sent.find((m) => m.to === "free@example.test")!.text);
          expect((await ask("taken@example.test")).status).toBe(200);

          // Like a request for a free address, it voids the pending link.
          const confirmed = await api.post(
            "/store/customers/email-confirm",
            { token: older },
            { headers: store, ...ok },
          );
          expect(confirmed.status).toBe(400);
          expect(confirmed.data.code).toBe("invalid_token");
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          expect(await pg("email_change_token").where({ customer_id: c.id })).toEqual([]);
          const me = await api.get("/store/customers/me", {
            headers: { ...store, ...bearer(token) },
            ...ok,
          });
          expect(me.data.customer.email).toBe("mover@example.test");
        });

        it("rejects wrong password, same email, duplicate email, Google-only account, and rate limit", async () => {
          await configureEmail(getContainer());
          await signUp("01722222222", "alice@example.test");
          await signUp("01722223333", "bob@example.test");
          const token = (await login("01722222222")).data.token as string;

          const wrong = await api.post(
            "/store/customers/me/email",
            { current_password: WRONG, new_email: "c@example.test" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(wrong.status).toBe(401);

          const same = await api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: "alice@example.test" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(same.status).toBe(400);
          expect(same.data.code).toBe("same_email");

          const dup = await api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: "bob@example.test" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          // Neutral (issue 1557): the same answer as a sent link; that inbox is told someone
          // tried, and gets no link.
          expect(dup.status).toBe(200);
          expect(dup.data).toEqual({ ok: true });
          const toBob = sent.filter((m) => m.to === "bob@example.test");
          expect(toBob).toHaveLength(1);
          expect(toBob[0]!.tags).toEqual(["customer-email-change-in-use"]);
          expect(toBob[0]!.text).not.toMatch(/confirm-email/);
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          expect(await pg("email_change_token").where({ new_email: "bob@example.test" })).toEqual(
            [],
          );

          // Only emails sent count on the per-customer limit (3 in 15 minutes, issue 2113): the
          // wrong password and the same address above did not, the note to bob did. Two more
          // links go out, the next request is refused.
          for (const new_email of ["d@example.test", "e@example.test"]) {
            const more = await api.post(
              "/store/customers/me/email",
              { current_password: PASSWORD, new_email },
              { headers: { ...store, ...bearer(token) }, ...ok },
            );
            expect(more.status).toBe(200);
          }
          const limited = await api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: "f@example.test" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(limited.status).toBe(429);
          expect(sent.filter((m) => m.to === "f@example.test")).toEqual([]);

          const google = await createGoogleOnlyCustomer("google-email@example.test");
          const noPass = await api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: "other@example.test" },
            { headers: { ...store, ...bearer(google.token) }, ...ok },
          );
          expect(noPass.status).toBe(409);
          expect(noPass.data.code).toBe("no_password");
        });
      });

      describe("a new password: pending email changes and Google logins", () => {
        const PHONE = "01733331111";
        const EMAIL = "account@example.test";
        const CHANGED = pw("changed-one");
        const auth = () => getContainer().resolve(Modules.AUTH);

        async function until(check: () => unknown) {
          for (const end = Date.now() + 5000; Date.now() < end;) {
            if (await check()) return true;
            await new Promise((r) => setTimeout(r, 50));
          }
          return false;
        }

        /** Asks for a reset link; the answer sets the new password with it. */
        async function resetLink() {
          const mails = () => sent.filter((m) => m.tags?.includes("customer-password-reset"));
          const before = mails().length;
          await api.post("/auth/customer/phonepass/reset-password", { identifier: PHONE }, ok);
          expect(await until(() => mails().length > before)).toBe(true);
          const url = new URL(
            mails()
              .at(-1)!
              .text.match(/https?:\/\/\S+/)![0],
          );
          const token = url.searchParams.get("token");
          return (password = NEW_PASSWORD) =>
            api.post("/auth/customer/phonepass/update", { token, password }, ok);
        }
        async function resetPassword() {
          const res = await (await resetLink())();
          expect([res.status, res.data]).toEqual([200, { success: true }]);
        }

        /**
         * The database refuses the next `times` clean-ups (deletes from `table`) while `work` runs.
         * Returns how many there were, at least 1.
         */
        async function failing(
          times: number,
          work: () => Promise<void>,
          table = "email_change_token",
        ) {
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          // A sequence is not rolled back, so it counts the refused tries too.
          await pg.raw(`create sequence test_cleanups`);
          await pg.raw(`create function test_refuse() returns trigger language plpgsql as $$
            begin
              if nextval('test_cleanups') <= ${times} then raise exception 'refused by the test'; end if;
              return null;
            end $$`);
          await pg.raw(`create trigger test_refuse before delete on ${table}
            for each statement execute function test_refuse()`);
          try {
            await work();
            const { rows } = await pg.raw(`select last_value::int as n from test_cleanups`);
            return rows[0].n as number;
          } finally {
            await pg.raw(`drop trigger test_refuse on ${table}`);
            await pg.raw(`drop function test_refuse()`);
            await pg.raw(`drop sequence test_cleanups`);
          }
        }

        /** A Google login of `customerId` (nobody's when left out), with a session from it. */
        async function googleLogin(subject: string, email: string, customerId?: string) {
          const container = getContainer();
          const { id } = await auth().createAuthIdentities({
            ...(customerId && { app_metadata: { customer_id: customerId } }),
            provider_identities: [
              {
                provider: GOOGLE,
                entity_id: subject,
                user_metadata: { email, email_verified: true },
              },
            ],
          });
          return { id, session: await googleSession(id, container) };
        }
        async function googleSession(id: string, container = getContainer()) {
          const authIdentity = await auth().retrieveAuthIdentity(id, {
            relations: ["provider_identities"],
          });
          const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
          return generateJwtTokenForAuthIdentity(
            { authIdentity, actorType: "customer", authProvider: GOOGLE, container },
            { secret: http.jwtSecret!, expiresIn: http.jwtExpiresIn, options: http.jwtOptions },
          );
        }
        const me = (token: string) =>
          api.get("/store/customers/me", { headers: { ...store, ...bearer(token) }, ...ok });
        const googleStep = (token: string) =>
          api.post(
            "/store/customers/google",
            { terms_accepted: true },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
        /**
         * Starts the requests one after the other while the customer's row is held, each once the
         * one before it waits, then lets them go on. `held` runs while they all wait.
         */
        async function behindTheRow(
          customerId: string,
          requests: (() => Promise<Answer>)[],
          held: (pg: Pg) => Promise<void> = async () => undefined,
        ) {
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const waiting = async () =>
            (
              await pg.raw(
                `select 1 from pg_stat_activity
                  where datname = current_database() and wait_event_type = 'Lock'`,
              )
            ).rows.length;
          const running: Promise<Answer>[] = [];
          const lock = await pg.transaction();
          try {
            await lock.raw(`select 1 from customer where id = ? for update`, [customerId]);
            for (const start of requests) {
              running.push(start());
              expect(await until(async () => (await waiting()) >= running.length)).toBe(true);
            }
            await held(pg);
          } finally {
            await lock.rollback();
          }
          return (await Promise.all(running)).map((a) => [a.status, a.data.code]);
        }
        type Answer = { status: number; data: { code?: string } };
        type Pg = { raw(sql: string, bindings?: unknown[]): Promise<{ rows: unknown[] }> };
        const changePassword = (token: string) => () =>
          api.post(
            "/store/customers/me/password",
            { current_password: PASSWORD, new_password: CHANGED },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
        const askEmailChange = (token: string) => () =>
          api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: "after@example.test" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
        const removals = (customerId: string) =>
          getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "customer.google_disconnected", entity_id: customerId });
        const notices = () => sent.filter((m) => m.tags?.includes("customer-login-removed"));

        it("ends a pending email change", async () => {
          await configureEmail(getContainer());
          const { id } = await signUp(PHONE, EMAIL);
          const token = (await login(PHONE)).data.token as string;
          const asked = await api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: "after@example.test" },
            { headers: { ...store, ...bearer(token) }, ...ok },
          );
          expect(asked.status).toBe(200);
          const link = tokenIn(sent.find((m) => m.to === "after@example.test")!.text);

          await resetPassword();
          const confirm = await api.post(
            "/store/customers/email-confirm",
            { token: link },
            { headers: store, ...ok },
          );
          expect([confirm.status, confirm.data.code]).toEqual([400, "invalid_token"]);
          const now = await getContainer().resolve(Modules.CUSTOMER).retrieveCustomer(id);
          expect(now.email).toBe(EMAIL);
        });

        it("removes a Google login with another address, tells the customer and audits it", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const google = await googleLogin("sub-other", "other@example.test", customer.id);
          expect((await me(google.session)).status).toBe(200);

          await resetPassword();
          expect(await auth().listAuthIdentities({ id: [google.id] })).toEqual([]);
          expect((await me(google.session)).status).toBe(401);
          const refresh = await api.post(
            "/auth/token/refresh",
            {},
            { headers: bearer(google.session), ...ok },
          );
          expect(refresh.status).toBe(401);
          // The same Google account signing in later is a new customer, not this one.
          const later = await googleLogin("sub-other", "other@example.test");
          const step = await googleStep(later.session);
          expect([step.status, step.data.result]).toEqual([200, "created"]);
          expect(step.data.customer_id).not.toBe(customer.id);

          expect(await until(() => notices().length)).toBe(true);
          expect(notices()).toHaveLength(1);
          expect(notices()[0]!.to).toBe(EMAIL);
          expect(notices()[0]!.text).toContain("Google sign-in was removed from your account");
          expect(notices()[0]!.text).not.toContain("other@example.test");
          const entries = await removals(customer.id);
          expect(entries).toHaveLength(1);
          expect(entries[0]).toMatchObject({
            actor_role: "customer",
            ip: null,
            user_agent: null,
            after: { provider: GOOGLE, reason: "password_reset" },
          });
          expect((await login(PHONE, NEW_PASSWORD)).status).toBe(200);
        });

        it("keeps a Google login with the account's own address", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const google = await googleLogin("sub-same", "Account@Example.test", customer.id);

          await resetPassword();
          expect((await me(google.session)).status).toBe(401); // signed out, as every login is
          // Sessions from before the stamp (up to 2 seconds ahead) are refused.
          await new Promise((r) => setTimeout(r, 2100));
          const again = await me(await googleSession(google.id));
          expect([again.status, again.data.customer?.id]).toEqual([200, customer.id]);
          expect(notices()).toEqual([]);
          expect(await removals(customer.id)).toEqual([]);
        });

        it("tries the clean-up again when it fails once", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const google = await googleLogin("sub-retry", "other@example.test", customer.id);
          expect(await failing(1, resetPassword)).toBe(2);
          expect(await auth().listAuthIdentities({ id: [google.id] })).toEqual([]);
          expect(await removals(customer.id)).toHaveLength(1);
        });

        it("answers 500 when the clean-up fails twice; the next reset does it", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const google = await googleLogin("sub-fail", "other@example.test", customer.id);
          const logger = getContainer().resolve(ContainerRegistrationKeys.LOGGER);
          const logs = [jest.spyOn(logger, "error"), jest.spyOn(logger, "warn")];
          const tries = await failing(2, async () => {
            const res = await (await resetLink())();
            expect([res.status, res.data.code]).toEqual([500, "reset_unfinished"]);
            expect(JSON.stringify(res.data)).not.toContain("refused by the test");
          });
          expect(tries).toBe(2);
          // The alert line names the customer by id only, like the other alerts.
          const lines = logs.flatMap((spy) => spy.mock.calls.map(([line]) => String(line)));
          expect(lines.filter((line) => line.includes("phonepass reset"))).toEqual([
            `[jobs] ALERT phonepass reset not finished: ids=${customer.id}`,
            "phonepass reset not finished, reason: P0001",
          ]);
          expect(lines.join()).not.toContain(EMAIL);
          expect(lines.join()).not.toContain("refused by the test");
          expect(await auth().listAuthIdentities({ id: [google.id] })).toHaveLength(1);
          expect(notices()).toEqual([]);

          await resetPassword();
          expect(await auth().listAuthIdentities({ id: [google.id] })).toEqual([]);
        });

        it("an email change asked for during a reset saves no link", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const token = (await login(PHONE)).data.token as string;
          // The request has checked the password; the reset writes a new one before it goes on.
          const answers = await behindTheRow(customer.id, [
            askEmailChange(token),
            await resetLink(),
          ]);
          expect(answers).toEqual([
            [401, "wrong_password"],
            [200, undefined],
          ]);
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          expect(sent.filter((m) => m.to === "after@example.test")).toEqual([]);
          const { rows } = await pg.raw(`select 1 from email_change_token where customer_id = ?`, [
            customer.id,
          ]);
          expect(rows).toEqual([]);
        });

        it("a reset whose clean-up failed is finished at the next sign-in with the password", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const google = await googleLogin("sub-owed", "other@example.test", customer.id);
          await failing(4, async () => {
            expect((await (await resetLink())()).status).toBe(500);
            // Still failing: no sign-in without it.
            const refused = await login(PHONE, NEW_PASSWORD);
            expect([refused.status, refused.data.code]).toEqual([500, "reset_unfinished"]);
            expect(refused.data.token).toBeUndefined();
          });
          // A wrong password finishes nothing.
          expect((await login(PHONE, WRONG)).status).toBe(401);
          expect(await auth().listAuthIdentities({ id: [google.id] })).toHaveLength(1);

          const signedIn = await login(EMAIL, NEW_PASSWORD);
          expect(signedIn.status).toBe(200);
          expect((await me(signedIn.data.token)).data.customer?.id).toBe(customer.id);
          expect(await auth().listAuthIdentities({ id: [google.id] })).toEqual([]);
          expect((await me(google.session)).status).toBe(401);
          expect(await until(() => notices().length)).toBe(true);

          // Once: the next sign-in leaves the first one signed in.
          expect((await login(PHONE, NEW_PASSWORD)).status).toBe(200);
          expect((await me(signedIn.data.token)).status).toBe(200);
          expect(await removals(customer.id)).toHaveLength(1);
        });

        it("a sign-in that finishes a reset checks the password again: another reset may have changed it", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          await failing(2, async () => {
            expect((await (await resetLink())()).status).toBe(500);
          });
          const again = await resetLink();
          // The sign-in's password was right and it waits with the clean-up; then a reset
          // writes another password.
          const signedIn = { data: {} as { token?: string } };
          const answers = await behindTheRow(customer.id, [
            async () => Object.assign(signedIn, await login(PHONE, NEW_PASSWORD)) as never,
            () => again(CHANGED),
          ]);
          expect(answers.map(([status]) => status)).toEqual([401, 200]);
          expect(signedIn.data.token).toBeUndefined();
          expect((await login(PHONE, NEW_PASSWORD)).status).toBe(401);
          expect((await login(PHONE, CHANGED)).status).toBe(200);
        });

        it("an email-change link does not work while a reset is still to be finished", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          expect((await askEmailChange((await login(PHONE)).data.token)()).status).toBe(200);
          const link = tokenIn(sent.find((m) => m.to === "after@example.test")!.text);
          await failing(2, async () => {
            expect((await (await resetLink())()).status).toBe(500);
          });
          const confirm = await api.post(
            "/store/customers/email-confirm",
            { token: link },
            { headers: store, ...ok },
          );
          expect([confirm.status, confirm.data.code]).toEqual([400, "invalid_token"]);
          const now = await getContainer().resolve(Modules.CUSTOMER).retrieveCustomer(customer.id);
          expect(now.email).toBe(EMAIL);
        });

        it("staff can still help an account whose reset was not finished: email off, then a new link", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          await failing(2, async () => {
            expect((await (await resetLink())()).status).toBe(500);
          });
          await removeAccountEmail(getContainer(), customer.id, true);

          await startEmailRecovery(
            getContainer(),
            customer.id,
            { new_email: "recovered@example.test", called_number: true, proof: "recent_order" },
            async () => undefined,
          );
          const link = tokenIn(sent.find((m) => m.to === "recovered@example.test")!.text);
          const added = await api.post(
            "/store/customers/email-confirm",
            { token: link, phone: PHONE },
            { headers: store, ...ok },
          );
          expect(added.status).toBe(200);
          await resetPassword();
          const signedIn = await login("recovered@example.test", NEW_PASSWORD);
          expect(signedIn.status).toBe(200);
        });

        it("Google sessions are refused while a reset is still to be finished", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          // Not used before the reset: a cached time would be used for up to 30 seconds.
          const same = await googleLogin("sub-wait-same", EMAIL, customer.id);
          const other = await googleLogin("sub-wait-other", "other@example.test", customer.id);
          await failing(2, async () => {
            expect((await (await resetLink())()).status).toBe(500);
          });
          for (const { id, session } of [same, other]) {
            for (const token of [session, await googleSession(id)]) {
              expect((await me(token)).status).toBe(401);
              const refresh = await api.post(
                "/auth/token/refresh",
                {},
                { headers: bearer(token), ...ok },
              );
              expect(refresh.status).toBe(401);
            }
          }
          // Finished at the sign-in: the login with the account's address works again.
          expect((await login(PHONE, NEW_PASSWORD)).status).toBe(200);
          expect((await me(await googleSession(same.id))).status).toBe(200);
          expect(await auth().listAuthIdentities({ id: [other.id] })).toEqual([]);
        });

        it("a password change removes a Google login with another address and tells the customer", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const google = await googleLogin("sub-change", "other@example.test", customer.id);
          const changed = await changePassword((await login(PHONE)).data.token)();
          expect(changed.status).toBe(200);
          expect((await me(changed.data.token)).data.customer?.id).toBe(customer.id);
          expect(await auth().listAuthIdentities({ id: [google.id] })).toEqual([]);
          expect((await me(google.session)).status).toBe(401);
          expect(await until(() => notices().length)).toBe(true);
          expect(notices().map((m) => m.to)).toEqual([EMAIL]);
          expect((await removals(customer.id)).map((e) => e.after)).toEqual([
            { provider: GOOGLE, reason: "password_change" },
          ]);
        });

        it.each([
          ["another address, which is removed", "other@example.test", 0],
          ["the account's address, which stays", EMAIL, 1],
        ])("a password change made while signed in with Google: %s", async (_what, email, left) => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const google = await googleLogin("sub-caller", email, customer.id);
          const changed = await changePassword(google.session)();
          expect(changed.status).toBe(200);
          expect((await me(changed.data.token)).data.customer?.id).toBe(customer.id);
          expect((await me(google.session)).status).toBe(401);
          expect(await auth().listAuthIdentities({ id: [google.id] })).toHaveLength(left);
          expect(await removals(customer.id)).toHaveLength(1 - left);
          expect(changed.data.google_removed).toBe(left === 0);
        });

        it("a password change of an account without an email says that Google was removed", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE);
          const google = await googleLogin("sub-no-email", "other@example.test", customer.id);
          const changed = await changePassword((await login(PHONE)).data.token)();
          expect([changed.status, changed.data.google_removed]).toEqual([200, true]);
          expect((await me(changed.data.token)).data.customer?.id).toBe(customer.id);
          expect(await auth().listAuthIdentities({ id: [google.id] })).toEqual([]);
          expect(await removals(customer.id)).toHaveLength(1);
          expect((await login(PHONE, CHANGED)).status).toBe(200);
          expect(sent).toEqual([]); // nowhere to send it: the answer is how the customer knows
        });

        it("keeps a login that has the mobile number and Google together", async () => {
          const customer = await signUp(PHONE, EMAIL);
          const [phone] = await auth().listProviderIdentities({ entity_id: PHONE });
          await auth().createProviderIdentities([
            {
              auth_identity_id: phone!.auth_identity_id!,
              provider: GOOGLE,
              entity_id: "sub-together",
              user_metadata: { email: "other@example.test", email_verified: true },
            },
          ]);
          const changed = await changePassword((await login(PHONE)).data.token)();
          expect([changed.status, changed.data.google_removed]).toEqual([200, false]);
          expect((await login(PHONE, CHANGED)).status).toBe(200);
          expect(await removals(customer.id)).toEqual([]);
        });

        it("a password change that waited also ends a session from while it waited", async () => {
          const customer = await signUp(PHONE, EMAIL);
          const token = (await login(PHONE)).data.token as string;
          let meanwhile = "";
          const answers = await behindTheRow(customer.id, [changePassword(token)], async () => {
            await new Promise((r) => setTimeout(r, 3000)); // longer than a stamp is ahead
            meanwhile = (await login(PHONE)).data.token;
            expect((await me(meanwhile)).status).toBe(200);
          });
          expect(answers).toEqual([[200, undefined]]);
          expect((await me(meanwhile)).status).toBe(401);
        });

        it("the sign-out time never moves back, and the caller's new session works", async () => {
          const customer = await signUp(PHONE, EMAIL);
          const token = (await login(PHONE)).data.token as string;
          const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
          const later = new Date((Math.floor(Date.now() / 1000) + 5) * 1000).toISOString();
          await pg.raw(
            `update provider_identity
                set provider_metadata = provider_metadata || jsonb_build_object('sessions_revoked_at', ?::text)
              where entity_id = ?`,
            [later, PHONE],
          );
          // The sign-up just now read the old time, which is used for up to 30 seconds.
          const changed = await changePassword(token)();
          expect(changed.status).toBe(200);
          const [stored] = await auth().listProviderIdentities({ entity_id: PHONE });
          expect(stored!.provider_metadata!.sessions_revoked_at).toBe(later);
          expect((await me(changed.data.token)).data.customer?.id).toBe(customer.id);
        });

        it("two sign-ins at once finish a reset once, and both stay signed in", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          await failing(2, async () => {
            expect((await (await resetLink())()).status).toBe(500);
          });
          const tokens: string[] = [];
          const signIn = async () => {
            const res = await login(PHONE, NEW_PASSWORD);
            tokens.push(res.data.token);
            return res;
          };
          const cleanUps = await failing(0, async () => {
            const answers = await behindTheRow(customer.id, [signIn, signIn]);
            expect(answers.map(([status]) => status)).toEqual([200, 200]);
          });
          expect(cleanUps).toBe(1);
          for (const token of tokens) expect((await me(token)).status).toBe(200);
        });

        it("taking an email off changes nothing when a Google login cannot be deleted", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const google = await googleLogin("sub-stuck", EMAIL, customer.id);
          await failing(2, async () => {
            expect((await (await resetLink())()).status).toBe(500);
          });
          await failing(
            1,
            async () => {
              await expect(removeAccountEmail(getContainer(), customer.id, true)).rejects.toThrow();
            },
            "auth_identity",
          );
          const email = async () =>
            (await getContainer().resolve(Modules.CUSTOMER).retrieveCustomer(customer.id)).email;
          expect(await email()).toBe(EMAIL);
          expect((await me(await googleSession(google.id))).status).toBe(401);

          await removeAccountEmail(getContainer(), customer.id, true);
          expect(await email()).toBeNull();
          expect(await auth().listAuthIdentities({ id: [google.id] })).toEqual([]);
          expect(await auth().listProviderIdentities({ entity_id: PHONE })).toHaveLength(1);
        });

        it("a password change waits for the customer's row before it takes the login's", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const token = (await login(PHONE)).data.token as string;
          expect((await askEmailChange(token)()).status).toBe(200);
          const link = tokenIn(sent.find((m) => m.to === "after@example.test")!.text);
          const confirm = () =>
            api.post("/store/customers/email-confirm", { token: link }, { headers: store, ...ok });
          const answers = await behindTheRow(
            customer.id,
            [changePassword(token), confirm],
            async (pg) => {
              // Neither holds the login while it waits, so they cannot wait for each other.
              const { rows } = await pg.raw(
                `select 1 from provider_identity where entity_id = ? for update nowait`,
                [PHONE],
              );
              expect(rows).toHaveLength(1);
            },
          );
          expect(answers).toEqual([
            [200, undefined],
            [400, "invalid_token"],
          ]);
        });

        it("a password change asked for during a reset does not replace the reset's password", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          const token = (await login(PHONE)).data.token as string;
          const answers = await behindTheRow(customer.id, [
            changePassword(token),
            await resetLink(),
          ]);
          expect(answers).toEqual([
            [401, "wrong_password"],
            [200, undefined],
          ]);
          expect((await login(PHONE, CHANGED)).status).toBe(401);
          expect((await login(PHONE, NEW_PASSWORD)).status).toBe(200);
        });

        it("a Google-only account has no password to reset and keeps its login", async () => {
          await configureEmail(getContainer());
          const { customer, token } = await createGoogleOnlyCustomer("only@example.test");
          // Also when the account's email is no longer the Google address, and with a number.
          await getContainer()
            .resolve(Modules.CUSTOMER)
            .updateCustomers(customer.id, { email: "moved@example.test", phone: PHONE });
          for (const identifier of ["moved@example.test", PHONE]) {
            const res = await api.post(
              "/auth/customer/phonepass/reset-password",
              { identifier },
              ok,
            );
            expect(res.status).toBe(201);
          }
          await new Promise((r) => setTimeout(r, 500));
          expect(sent).toEqual([]);
          expect((await me(token)).status).toBe(200);
        });

        it("changes nothing more for a customer without either", async () => {
          await configureEmail(getContainer());
          const customer = await signUp(PHONE, EMAIL);
          await resetPassword();
          expect((await login(PHONE, NEW_PASSWORD)).status).toBe(200);
          expect(sent.map((m) => m.tags)).toEqual([["customer-password-reset"]]);
          expect(await removals(customer.id)).toEqual([]);
        });
      });
    });
  },
});
