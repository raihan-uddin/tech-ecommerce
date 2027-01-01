import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import {
  confirmCustomerEmail,
  emailConfirmation,
  sendEmailConfirmation,
} from "../../src/lib/email-confirmation";
import { checkConnectGrant } from "../../src/lib/google-connect-grant";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { MATRIX } from "../../src/lib/rbac/matrix";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { forgetRevocation } from "../../src/lib/session-revocation";
import removeAccountEmail from "../../src/scripts/remove-account-email";
import { GOOGLE } from "../../src/modules/auth-google/service";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
// Built at run time, so no literal looks like a real password to a secret scanner.
const pw = (s: string) => ["t", s, "Z9"].join("-");
const PASSWORD = pw("camera");
const NEW_PASSWORD = pw("fresh-one");
const PHONE = "01712345678";
const EMAIL = "rahim@example.test";
const BODY = { new_email: EMAIL, called_number: true, proof: "recent_order" };
const linkIn = (text: string) => new URL(text.match(/https?:\/\/\S+/)![0]);
const tokenIn = (text: string) =>
  new URLSearchParams(linkIn(text).hash.slice(1)).get("token") as string;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("an email for an account without one, started by the Owner (issue 2000)", () => {
      let store: Record<string, string>;
      let brevo: ReturnType<typeof mockBrevo>;
      let owner: { headers: Record<string, string> };
      let customerId: string;

      const signUp = async (phone: string, email?: string) => {
        const reg = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: PASSWORD,
          ...(email && { email }),
        });
        const made = await api.post(
          "/store/customers",
          { first_name: "Rahim", last_name: "Uddin", ...(email && { email }) },
          { headers: { ...store, authorization: `Bearer ${reg.data.token}` } },
        );
        return made.data.customer.id as string;
      };
      const start = (body: object = BODY, headers = owner.headers, id = customerId) =>
        api.post(`/admin/customers/${id}/email-recovery`, body, { headers, ...ok });
      const open = (token: string, phone: string = PHONE) =>
        api.post("/store/customers/email-confirm", { token, phone }, { headers: store, ...ok });
      const customer = (id = customerId) =>
        getContainer().resolve(Modules.CUSTOMER).retrieveCustomer(id);
      const login = (identifier: string, password: string) =>
        api.post("/auth/customer/phonepass", { identifier, password }, ok);
      const audit = async (action: string) =>
        (
          await getContainer()
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw(`select * from audit_entry where action = ? order by created_at`, [action])
        ).rows;
      const links = () => brevo.sent.filter((m) => m.text.includes("/account/add-email#"));

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        await seedRoles(container);
        brevo = mockBrevo();
        customerId = await signUp(PHONE);
        await configureEmail(container);
        owner = await staffUser(container, "owner");
      });

      afterEach(() => jest.restoreAllMocks());

      it("the customer opens the link, enters their number, and then resets the password", async () => {
        const res = await start({ ...BODY, new_email: " Rahim@Example.test " });
        expect([res.status, res.data]).toEqual([200, { ok: true }]);
        expect(links()).toHaveLength(1);
        const mail = links()[0]!;
        expect([mail.to, mail.subject]).toEqual([EMAIL, "Add this email address to your account"]);

        // Nothing changes until the customer opens the link.
        expect((await customer()).email).toBeNull();
        expect((await login(PHONE, PASSWORD)).status).toBe(200);

        expect(`${mail.text}${mail.html}`).not.toContain("5678");
        const token = tokenIn(mail.text);
        expect((await open(token, "+880 1712-345678")).status).toBe(200);
        expect((await customer()).email).toBe(EMAIL);
        expect((await open(token)).status).toBe(400);

        const [started, ...more] = await audit("customer.email_recovery_started");
        expect(more).toEqual([]);
        expect(started).toMatchObject({
          actor_role: "owner",
          entity_id: customerId,
          after: { checks: ["called_number", "recent_order"] },
        });
        expect(started.actor_user_id).toBeTruthy();
        const changed = await audit("customer.email_changed");
        expect(changed).toHaveLength(1);
        expect(changed[0].after).toEqual({ fields: ["email"], started_by: "staff" });
        expect(JSON.stringify([started, changed])).not.toMatch(/rahim/i);

        await api.post("/auth/customer/phonepass/reset-password", { identifier: EMAIL }, ok);
        const reset = () => brevo.sent.find((m) => m.text.includes("/account/reset-password?"));
        for (let n = 0; n < 100 && !reset(); n++) await new Promise((r) => setTimeout(r, 50));
        const update = await api.post(
          "/auth/customer/phonepass/update",
          { token: linkIn(reset()!.text).searchParams.get("token"), password: NEW_PASSWORD },
          ok,
        );
        expect(update.status).toBe(200);
        expect((await login(PHONE, NEW_PASSWORD)).status).toBe(200);
        expect((await login(PHONE, PASSWORD)).status).toBe(401);

        // The customer says it was not them: support takes it all off again, with the sessions of
        // a Google login that was connected in between and an unused permission to connect one.
        const container = getContainer();
        // A reset ends every session up to two seconds ahead: sign in after that.
        await new Promise((r) => setTimeout(r, 2500));
        const session = (await login(PHONE, NEW_PASSWORD)).data.token as string;
        const googleLogin = await container.resolve(Modules.AUTH).createAuthIdentities({
          app_metadata: { customer_id: customerId },
          provider_identities: [{ entity_id: "g-2", provider: GOOGLE }],
        });
        const { http } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE).projectConfig;
        const bearer = (token: string) => ({ ...store, authorization: `Bearer ${token}` });
        const withGoogle = bearer(
          generateJwtToken(
            {
              actor_id: customerId,
              actor_type: "customer",
              auth_identity_id: googleLogin.id,
              auth_provider: GOOGLE,
              app_metadata: { customer_id: customerId },
            },
            { secret: http.jwtSecret, expiresIn: "1h" },
          ),
        );
        const paths = ["/store/customers/me", "/store/orders", "/store/customers/me/addresses"];
        const seen = async () => {
          const out: number[] = [];
          for (const path of paths) {
            out.push((await api.get(path, { headers: withGoogle, ...ok })).status);
          }
          return out;
        };
        expect(await seen()).toEqual([200, 200, 200]);
        const { grant } = (
          await api.post(
            "/store/customers/me/google/connect-grant",
            { current_password: NEW_PASSWORD },
            { headers: bearer(session), ...ok },
          )
        ).data;
        expect(await checkConnectGrant(container, customerId, grant)).toBe(true);

        for (let n = 0; n < 2; n++) await removeAccountEmail({ container, args: [customerId] });
        expect(await checkConnectGrant(container, customerId, grant)).toBe(false);
        // The command runs beside the server, which keeps what it knew for up to 30 seconds.
        forgetRevocation([googleLogin.id]);
        expect(await seen()).toEqual([401, 401, 401]);
        const refresh = await api.post("/auth/token/refresh", {}, { headers: withGoogle, ...ok });
        expect(refresh.status).toBe(401);
        expect((await customer()).email).toBeNull();
        expect((await login(PHONE, NEW_PASSWORD)).status).toBe(401);
        const me = await api.get("/store/customers/me", {
          headers: { ...store, authorization: `Bearer ${session}` },
          ...ok,
        });
        expect(me.status).toBe(401);
        const google = await container
          .resolve(Modules.AUTH)
          .listProviderIdentities({ provider: GOOGLE, entity_id: "g-2" });
        expect(google).toEqual([]);
        expect(await audit("customer.email_removed")).toHaveLength(2);
        expect((await start()).status).toBe(200);
      });

      it("taking an email off is refused for an account that got none from staff, unless forced", async () => {
        const id = await signUp("01812345678", "own@example.test");
        const container = getContainer();
        await expect(removeAccountEmail({ container, args: [id] })).rejects.toThrow(
          /Nothing was changed/,
        );
        expect((await customer(id)).email).toBe("own@example.test");
        expect((await login("01812345678", PASSWORD)).status).toBe(200);
        await confirmCustomerEmail(container, id, "own@example.test", "link", true);
        await removeAccountEmail({ container, args: [id, "force"] });
        expect((await customer(id)).email).toBeNull();
        // The same address added again starts from nothing.
        await container.resolve(Modules.CUSTOMER).updateCustomers(id, {
          email: "own@example.test",
        } as never);
        expect(await emailConfirmation(container, id)).toMatchObject({
          confirmed: false,
          holder: false,
        });
        await confirmCustomerEmail(container, id, "own@example.test", "email_change");
        expect(await emailConfirmation(container, id)).toMatchObject({
          confirmed: true,
          holder: false,
        });
        expect((await login("01812345678", PASSWORD)).status).toBe(401);
      });

      it("taking an email off also tidies its confirmation row, and the address can be confirmed again", async () => {
        const email = "pending@example.test";
        const id = await signUp("01812345679", email);
        const container = getContainer();
        const sent = () =>
          brevo.sent.filter((m) => m.to === email && m.text.includes("/account/confirm-email#"));
        for (let n = 0; n < 100 && !sent().length; n++) await new Promise((r) => setTimeout(r, 50));
        const confirm = (token: string) =>
          api.post("/store/customers/email-confirm", { token }, { headers: store, ...ok });

        await removeAccountEmail({ container, args: [id, "force"] });
        const { rows } = await container.resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(
          `select email, confirmed_at, source, holder_email, token_hash, token_email, token_expires_at
               from customer_email_confirmation where customer_id = ?`,
          [id],
        );
        expect(rows.map((r: object) => Object.values(r))).toEqual([Array(7).fill(null)]);

        await container.resolve(Modules.CUSTOMER).updateCustomers(id, { email } as never);
        const old = await confirm(tokenIn(sent()[0]!.text));
        expect([old.status, old.data.code]).toEqual([400, "invalid_token"]);
        expect(await emailConfirmation(container, id)).toMatchObject({ confirmed: false });
        expect(await sendEmailConfirmation(container, id, "en")).toEqual({ status: "sent" });
        expect((await confirm(tokenIn(sent()[1]!.text))).status).toBe(200);
        expect(await emailConfirmation(container, id)).toMatchObject({ confirmed: true });
      });

      it("a wrong number and a dead link get the same answer; the fifth wrong one ends the link", async () => {
        expect((await start()).status).toBe(200);
        const token = tokenIn(links()[0]!.text);
        // Without a number, or without the mark that asks for it, nothing is added.
        for (const body of [{ token }, { token, phone: "123" }, { token: token.slice(2) }]) {
          const res = await api.post("/store/customers/email-confirm", body, {
            headers: store,
            ...ok,
          });
          expect(res.status).toBe(400);
        }
        const dead = await open(`s.${"a".repeat(43)}`);
        expect([dead.status, dead.data.code]).toEqual([400, "invalid_token"]);
        const wrong = await Promise.all([1, 2, 3, 4, 5].map((n) => open(token, `0181234567${n}`)));
        for (const res of wrong) expect([res.status, res.data]).toEqual([400, dead.data]);
        const late = await open(token);
        expect([late.status, late.data]).toEqual([400, dead.data]);
        expect((await customer()).email).toBeNull();
        const stopped = await audit("customer.email_recovery_stopped");
        expect(stopped.map((e: { after: unknown }) => e.after)).toEqual([
          { fields: ["email"], reason: "wrong_number" },
        ]);

        // A new link has its own tries, but an account has ten a day.
        expect((await start()).status).toBe(200);
        const next = tokenIn(links()[1]!.text);
        for (const n of [1, 2, 3, 4]) {
          expect((await open(next, `0181234567${n}`)).status).toBe(400);
        }
        expect((await start()).status).toBe(200);
        const third = tokenIn(links()[2]!.text);
        expect((await open(third, "01812345678")).status).toBe(400);
        // The day's tries are used up, also for a link that was never tried.
        await getContainer()
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw(`update email_change_token set consumed_at = null where consumed_at is not null`);
        expect((await open(third)).data).toEqual(dead.data);
        const more = await start({ ...BODY, new_email: "other@example.test" });
        expect([more.status, more.data.code]).toEqual([429, "too_many_tries"]);
        expect((await customer()).email).toBeNull();
      });

      it("a newer link, or an email added another way, ends the link", async () => {
        const dead = await open(`s.${"a".repeat(43)}`);
        expect((await start()).status).toBe(200);
        expect((await start()).status).toBe(200);
        const [first, second] = links().map((m) => tokenIn(m.text)) as [string, string];
        expect((await open(first)).data).toEqual(dead.data);
        await getContainer()
          .resolve(Modules.CUSTOMER)
          .updateCustomers(customerId, { email: "own@example.test" });
        expect((await open(second)).data).toEqual(dead.data);
        expect((await customer()).email).toBe("own@example.test");
      });

      it("a signed-in customer who adds a first email themselves is not asked for the number", async () => {
        const session = (await login(PHONE, PASSWORD)).data.token as string;
        const asked = await api.post(
          "/store/customers/me/email",
          { current_password: PASSWORD, new_email: EMAIL },
          { headers: { ...store, authorization: `Bearer ${session}` }, ...ok },
        );
        expect(asked.status).toBe(200);
        const mail = brevo.sent.find((m) => m.text.includes("/account/confirm-email#"))!;
        const res = await api.post(
          "/store/customers/email-confirm",
          { token: tokenIn(mail.text) },
          { headers: store, ...ok },
        );
        expect(res.status).toBe(200);
        expect((await customer()).email).toBe(EMAIL);
        expect((await audit("customer.email_changed"))[0].after).toEqual({ fields: ["email"] });
      });

      it("only the Owner, with both checks and a valid address", async () => {
        for (const role of Object.keys(MATRIX.roles).filter((r) => r !== "owner")) {
          const { headers } = await staffUser(getContainer(), role);
          expect([role, (await start(BODY, headers)).status]).toEqual([role, 403]);
        }
        expect((await start(BODY, {} as typeof owner.headers)).status).toBe(401);
        for (const body of [
          {},
          { ...BODY, new_email: "not-an-address" },
          { ...BODY, called_number: false },
          { ...BODY, called_number: undefined },
          { ...BODY, proof: undefined },
          { ...BODY, proof: "they_said_so" },
          { ...BODY, note: "x" },
        ]) {
          expect([body, (await start(body)).status]).toEqual([body, 400]);
        }
        expect(links()).toEqual([]);
        expect(await audit("customer.email_recovery_started")).toEqual([]);
      });

      it("not for an account with an email, one without a password, a guest or an unknown id", async () => {
        const container = getContainer();
        const withEmail = await signUp("01812345678", "karim@example.test");
        const customers = container.resolve(Modules.CUSTOMER);
        const google = await customers.createCustomers({ first_name: "G", has_account: true });
        await container.resolve(Modules.AUTH).createAuthIdentities({
          app_metadata: { customer_id: google.id },
          provider_identities: [{ entity_id: "g-1", provider: GOOGLE }],
        });
        const guest = await customers.createCustomers({ email: "guest@example.test" });
        for (const [id, status, code] of [
          [withEmail, 409, "has_email"],
          [google.id, 409, "no_password"],
          [guest.id, 404, "not_found"],
          ["cus_unknown", 404, "not_found"],
        ] as const) {
          const res = await start(BODY, owner.headers, id);
          expect([id, res.status, res.data.code]).toEqual([id, status, code]);
        }
        expect(links()).toEqual([]);
      });

      it("another account's address is refused, also when it gets one before the link is opened", async () => {
        const customers = getContainer().resolve(Modules.CUSTOMER);
        // A guest with the same address is no obstacle.
        await customers.createCustomers({ email: EMAIL });
        expect((await start()).status).toBe(200);

        await signUp("01812345678", EMAIL);
        const late = await open(tokenIn(links().find((m) => m.subject.startsWith("Add"))!.text));
        expect([late.status, late.data.code]).toEqual([409, "email_in_use"]);
        const again = await start({ ...BODY, new_email: "RAHIM@example.test" });
        expect([again.status, again.data.code]).toEqual([409, "email_in_use"]);
        expect((await customer()).email).toBeNull();
      });

      it("three links a day to one address, five an hour by one person, none counted when no email goes out", async () => {
        brevo.down = true;
        const failed = await start();
        expect([failed.status, failed.data.code]).toEqual([503, "email_unavailable"]);
        brevo.down = false;
        for (let n = 0; n < 3; n++) expect((await start()).status).toBe(200);
        // Only the latest link works.
        expect((await open(tokenIn(links()[0]!.text))).status).toBe(400);
        const fourth = await start();
        expect([fourth.status, fourth.data.code]).toEqual([429, "recipient_limit"]);

        const sixth = await start({ ...BODY, new_email: "other@example.test" });
        expect([sixth.status, sixth.data.type]).toEqual([429, "too_many_requests"]);
        const second = await staffUser(getContainer(), "owner");
        const body = { ...BODY, new_email: "other@example.test", locale: "bn" };
        expect((await start(body, second.headers)).status).toBe(200);
        expect(links().at(-1)!.subject).toBe("আপনার অ্যাকাউন্টে এই ইমেইল ঠিকানা যোগ করুন");
      });

      it("a staff phone edit keeps one account per number, also when a phone is missing on the page", async () => {
        const container = getContainer();
        const customers = container.resolve(Modules.CUSTOMER);
        const { headers } = await staffUser(container, "sales_showroom");
        const edit = async (id: string, phone: string | null) => {
          const res = await api.post(`/admin/customers/${id}`, { phone }, { headers, ...ok });
          return [res.status, res.data.code];
        };
        const google = await customers.createCustomers({
          email: "g@example.test",
          phone: "01512345678",
          has_account: true,
        });
        await container.resolve(Modules.AUTH).createAuthIdentities({
          app_metadata: { customer_id: google.id },
          provider_identities: [{ entity_id: "g-1", provider: GOOGLE }],
        });
        expect(await edit(google.id, "+880 1712-345678")).toEqual([409, "phone_taken"]);
        expect((await customer(google.id)).phone).toBe("01512345678");
        expect(await edit(google.id, "01612345678")).toEqual([200, undefined]);
        // A guest may have the number of an account.
        const guest = await customers.createCustomers({ email: "guest@example.test" });
        expect(await edit(guest.id, PHONE)).toEqual([200, undefined]);

        // The customer row lost its number: only the number they sign in with can go back.
        await customers.updateCustomers(customerId, { phone: null });
        expect(await edit(customerId, "01912345678")).toEqual([400, "phonepass_login_phone"]);
        expect(await edit(customerId, PHONE)).toEqual([200, undefined]);
        expect((await customer()).phone).toBe(PHONE);

        const refused = await audit("customer.phone_edit_refused");
        expect(refused.map((e: { after: { reason: string } }) => e.after.reason)).toEqual([
          "phone_taken",
          "phonepass_login",
        ]);
        expect(JSON.stringify(refused.map((e: { after: unknown }) => e.after))).not.toMatch(/01\d/);
      });
    });
  },
});
