import { createHash } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import {
  confirmCustomerEmail,
  EMAIL_CONFIRM_MAX_PER_ADDRESS,
  emailConfirmation,
  sendEmailConfirmation,
} from "../../src/lib/email-confirmation";
import { clearExpiredEmailConfirmLinks } from "../../src/jobs/prune-email-change-tokens";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { CONFIRM_EXISTING_CUSTOMERS_SQL } from "../../src/modules/email-change/confirm-existing";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";

jest.setTimeout(300 * 1000);

// The confirmed flag of a customer's email (issue 1588): how it becomes true (the
// confirm-your-email link, the email-change link, a Google sign-in, the one-time migration), that
// it resets when the email changes, and every refusal of the two routes. The send gates are in
// builder-quote-email.spec.ts (quote emails), price-alerts.spec.ts and demand.spec.ts (alerts).

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PASSWORD = ["t", "confirm", "Z9"].join("-");
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const STATUS = "/store/customers/me/email-confirmation";
const COMPLETE = "/store/customers/email-confirm";
const INVALID = {
  type: "not_allowed",
  code: "invalid_token",
  message: "This confirmation link is invalid or has expired.",
};

// The link carries its token in the fragment (#token=…), so it reaches no server log or referrer.
const tokenIn = (text: string) =>
  new URLSearchParams(new URL(text.match(/https?:\/\/\S+/)![0]).hash.slice(1)).get("token")!;

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("customer email: the confirmed flag (issue 1588)", () => {
      let store: Record<string, string>;
      let brevo: ReturnType<typeof mockBrevo>;
      const storefrontUrl = process.env.STOREFRONT_URL;
      const clientId = process.env.CLIENT;

      beforeEach(async () => {
        resetRateLimits();
        brevo = mockBrevo();
        process.env.STOREFRONT_URL = "https://shop.example.test";
        process.env.CLIENT = client!.id; // a Bangla link asks the client whether /bn is on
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

      const pg = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as Pg;
      const flag = (customerId: string) => emailConfirmation(getContainer(), customerId);
      const rowOf = async (customerId: string) =>
        (
          await pg().raw(`select * from customer_email_confirmation where customer_id = ?`, [
            customerId,
          ])
        ).rows[0];
      const sentTo = (email: string) => brevo.sent.filter((m) => m.to === email);
      /** The registration email is sent after the answer: wait for it. */
      async function waitForSent(email: string, n = 1) {
        for (let i = 0; i < 100 && sentTo(email).length < n; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        return sentTo(email);
      }

      async function signUp(phone: string, email?: string, headers: object = {}) {
        const reg = await api.post(
          "/auth/customer/phonepass/register",
          { phone, password: PASSWORD, ...(email && { email }) },
          ok,
        );
        expect(reg.status).toBe(200);
        const created = await api.post(
          "/store/customers",
          { first_name: "Rahim", last_name: "Uddin", ...(email && { email }) },
          { headers: { ...store, ...bearer(reg.data.token), ...headers }, ...ok },
        );
        expect(created.status).toBe(200);
        if (email) await waitForSent(email);
        const login = await api.post(
          "/auth/customer/phonepass",
          { identifier: phone, password: PASSWORD },
          ok,
        );
        return {
          id: created.data.customer.id as string,
          token: login.data.token as string,
          auth: { headers: { ...store, ...bearer(login.data.token as string) }, ...ok },
        };
      }
      const status = (who: { auth: object }) => api.get(STATUS, who.auth);
      const ask = (who: { auth: object }, body: object = {}) => api.post(STATUS, body, who.auth);
      const complete = (token: string, config: object = { headers: store, ...ok }) =>
        api.post(COMPLETE, { token }, config);

      /** A Google login (as the callback leaves it), optionally already linked to a customer. */
      async function googleToken(email: string, customerId?: string, verified = true) {
        const container = getContainer();
        const [identity] = await container.resolve(Modules.AUTH).createAuthIdentities([
          {
            ...(customerId && { app_metadata: { customer_id: customerId } }),
            provider_identities: [
              {
                provider: "google",
                entity_id: `google-sub-${email}`,
                user_metadata: { email, ...(verified ? { email_verified: true } : {}) },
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
      const googleFinish = (token: string) =>
        api.post(
          "/store/customers/google",
          { terms_accepted: true },
          { headers: { ...store, ...bearer(token) }, ...ok },
        );

      it("registration with an email sends the link; the email is unconfirmed until it is used, once", async () => {
        const email = "rahim@example.test";
        const me = await signUp("01711158801", email);
        const [mail, ...more] = sentTo(email);
        expect(more).toHaveLength(0);
        expect(mail!.subject).toBe("Confirm your email address");
        expect(mail!.text).toContain("https://shop.example.test/account/confirm-email#token=");
        expect(mail!.text).toContain("60 minutes");

        const before = await status(me);
        expect(before.status).toBe(200);
        expect(before.headers["cache-control"]).toBe("private, no-store");
        expect(before.data).toEqual({ email, confirmed: false, holder: false });

        // Only the token's SHA-256 is stored, with the address the link was sent to.
        const token = tokenIn(mail!.text);
        expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        const pending = await rowOf(me.id);
        expect(pending!.token_hash).toBe(createHash("sha256").update(token).digest("hex"));
        expect(pending!.token_email).toBe(email);
        expect(JSON.stringify(pending)).not.toContain(token);

        // The link works without a sign-in (it may be opened on another device).
        const done = await complete(token);
        expect(done.status).toBe(200);
        expect(done.data).toEqual({ ok: true, kind: "confirmed", holder: false });
        expect((await status(me)).data).toEqual({ email, confirmed: true, holder: false });
        const row = await rowOf(me.id);
        expect(row).toMatchObject({ email, source: "link", token_hash: null, token_email: null });

        // Single use.
        const again = await complete(token);
        expect(again.status).toBe(400);
        expect(again.data).toEqual(INVALID);

        // Audited like the other credential changes: field names only, no IP or user agent.
        const [entry, ...others] = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "customer.email_confirmed" });
        expect(others).toHaveLength(0);
        expect(entry).toMatchObject({
          entity_type: "customer",
          entity_id: me.id,
          actor_role: "customer",
          ip: null,
          user_agent: null,
          after: { fields: ["email"] },
        });
        expect(JSON.stringify(entry)).not.toContain(email);
      });

      it("registration in Bangla sends the Bangla email; an account without an email gets none", async () => {
        const email = "karim@example.test";
        await signUp("01711158802", email, { "x-medusa-locale": "bn" });
        expect(sentTo(email)[0]!.subject).toBe("আপনার ইমেইল ঠিকানা নিশ্চিত করুন");

        const sentBefore = brevo.sent.length;
        const phoneOnly = await signUp("01711158803");
        expect((await status(phoneOnly)).data).toEqual({
          email: null,
          confirmed: false,
          holder: false,
        });
        const refused = await ask(phoneOnly);
        expect(refused.status).toBe(409);
        expect(refused.data.code).toBe("no_email");
        expect(brevo.sent).toHaveLength(sentBefore);
      });

      it("asking for the link: signed in only, own email only, the newest link wins, nothing once confirmed", async () => {
        expect((await api.get(STATUS, { headers: store, ...ok })).status).toBe(401);
        expect((await api.post(STATUS, {}, { headers: store, ...ok })).status).toBe(401);

        const email = "asks@example.test";
        const me = await signUp("01711158804", email);
        const first = tokenIn(sentTo(email)[0]!.text);

        // The route takes no address: an extra key is refused and nothing is sent.
        const extra = await ask(me, { email: "victim@example.test" });
        expect(extra.status).toBe(400);
        expect(brevo.sent).toHaveLength(1);

        const asked = await ask(me, { locale: "bn" });
        expect(asked.status).toBe(200);
        expect(asked.data).toEqual({ status: "sent" });
        const [, second] = sentTo(email);
        expect(second!.subject).toBe("আপনার ইমেইল ঠিকানা নিশ্চিত করুন");

        // The first link stopped working when the second was made.
        const old = await complete(first);
        expect(old.status).toBe(400);
        expect(old.data).toEqual(INVALID);
        expect((await status(me)).data.confirmed).toBe(false);
        expect((await complete(tokenIn(second!.text))).status).toBe(200);
        expect((await status(me)).data).toMatchObject({ confirmed: true, holder: false });

        // Confirmed, but not while signed in to the account: the link is sent again, and opened
        // in the account's own browser it is the holder's confirmation (issue 2112).
        expect((await ask(me)).data).toEqual({ status: "sent" });
        const third = (await waitForSent(email, 3))[2];
        const own = await complete(tokenIn(third!.text), me.auth);
        expect(own.data).toEqual({ ok: true, kind: "confirmed", holder: true });
        expect((await status(me)).data).toEqual({ email, confirmed: true, holder: true });
        expect(await rowOf(me.id)).toMatchObject({ email, holder_email: email });

        // Already confirmed by the holder: says so and sends nothing.
        const sentBefore = brevo.sent.length;
        resetRateLimits(); // the fourth request of this customer
        const none = await ask(me);
        expect(none.status).toBe(200);
        expect(none.data).toEqual({ status: "confirmed" });
        expect(brevo.sent).toHaveLength(sentBefore);
      });

      it("a wrong, expired or foreign token is the same 400; a signed-in stranger cannot confirm for someone else", async () => {
        const email = "expiry@example.test";
        const me = await signUp("01711158805", email);
        const token = tokenIn(sentTo(email)[0]!.text);

        // Not a token at all, and a token that was never issued.
        expect((await complete("short")).status).toBe(400);
        const unknown = await complete("A".repeat(43));
        expect(unknown.status).toBe(400);
        expect(unknown.data).toEqual(INVALID);

        // Expired.
        await pg().raw(
          `update customer_email_confirmation set token_expires_at = now() - interval '1 second'
            where customer_id = ?`,
          [me.id],
        );
        const expired = await complete(token);
        expect(expired.status).toBe(400);
        expect(expired.data).toEqual(INVALID);
        expect((await status(me)).data.confirmed).toBe(false);

        // A link confirms the account it was made for, whoever is signed in when it is opened.
        expect((await ask(me)).data).toEqual({ status: "sent" });
        const fresh = tokenIn(sentTo(email)[1]!.text);
        const other = await signUp("01711158806", "other@example.test");
        // It is not the holder's confirmation then.
        expect((await complete(fresh, other.auth)).data).toEqual({
          ok: true,
          kind: "confirmed",
          holder: false,
        });
        expect((await status(me)).data).toMatchObject({ confirmed: true, holder: false });
        expect((await status(other)).data.confirmed).toBe(false);
      });

      it("limits: 3 requests per customer in 15 minutes, and 3 links per address a day", async () => {
        const email = "limits@example.test";
        const me = await signUp("01711158807", email); // link 1 of the day for this address
        expect((await ask(me)).status).toBe(200); // 2
        expect((await ask(me)).status).toBe(200); // 3
        expect(sentTo(email)).toHaveLength(EMAIL_CONFIRM_MAX_PER_ADDRESS);

        // The address has had its links for the day.
        const capped = await ask(me);
        expect(capped.status).toBe(429);
        expect(capped.data.code).toBe("recipient_limit");
        expect(capped.headers["retry-after"]).toBe("86400");
        // The customer's own cap (the route's limiter) answers before anything else.
        const limited = await ask(me);
        expect(limited.status).toBe(429);
        expect(limited.data.code).toBeUndefined();
        expect(sentTo(email)).toHaveLength(EMAIL_CONFIRM_MAX_PER_ADDRESS);

        // The last link sent still works.
        const last = tokenIn(sentTo(email)[2]!.text);
        expect((await complete(last)).status).toBe(200);
      });

      it("an email outage is a 503 and does not use up the address's links", async () => {
        const email = "outage@example.test";
        const me = await signUp("01711158808", email);
        brevo.down = true;
        for (let i = 0; i < 2; i++) {
          const res = await ask(me);
          expect(res.status).toBe(503);
          expect(res.data.code).toBe("email_unavailable");
        }
        brevo.down = false;
        // Past the route's own per-customer limiter: had the two failures counted, the address
        // would have had its three links (the registration's and those two) and this is refused.
        const send = () => sendEmailConfirmation(getContainer(), me.id, "en");
        expect(await send()).toEqual({ status: "sent" });
        expect(await send()).toEqual({ status: "sent" });
        expect(sentTo(email)).toHaveLength(EMAIL_CONFIRM_MAX_PER_ADDRESS);
        await expect(send()).rejects.toMatchObject({ code: "recipient_limit", status: 429 });
      });

      it("the flag resets when the email changes, and a link sent to the old address stops working", async () => {
        const email = "before@example.test";
        const me = await signUp("01711158809", email);
        expect((await complete(tokenIn(sentTo(email)[0]!.text))).status).toBe(200);
        expect((await flag(me.id)).confirmed).toBe(true);

        // Any change of the email (here by staff, through the customer module).
        const customers = getContainer().resolve(Modules.CUSTOMER);
        await customers.updateCustomers(me.id, { email: "after@example.test" });
        expect(await flag(me.id)).toEqual({
          email: "after@example.test",
          confirmed: false,
          holder: false,
        });

        // A link asked for the new address…
        expect((await ask(me)).data).toEqual({ status: "sent" });
        const token = tokenIn(sentTo("after@example.test")[0]!.text);
        // …does not confirm a third address the account moved to meanwhile.
        await customers.updateCustomers(me.id, { email: "third@example.test" });
        expect((await complete(token)).status).toBe(400);
        expect((await flag(me.id)).confirmed).toBe(false);

        // Back on the confirmed address: confirmed again without another link.
        await customers.updateCustomers(me.id, { email });
        expect((await flag(me.id)).confirmed).toBe(true);
      });

      it("the email-change link (issue 789) confirms the new address", async () => {
        const me = await signUp("01711158810", "typed@example.test");
        expect((await flag(me.id)).confirmed).toBe(false);
        const asked = await api.post(
          "/store/customers/me/email",
          { current_password: PASSWORD, new_email: "moved@example.test" },
          me.auth,
        );
        expect(asked.status).toBe(200);
        const token = tokenIn(sentTo("moved@example.test")[0]!.text);
        const done = await complete(token);
        expect(done.status).toBe(200);
        expect(done.data).toEqual({ ok: true, kind: "changed" });
        expect(await flag(me.id)).toEqual({
          email: "moved@example.test",
          confirmed: true,
          holder: false,
        });
        expect(await rowOf(me.id)).toMatchObject({
          email: "moved@example.test",
          source: "email_change",
        });
      });

      it("a Google sign-in confirms the account's email only when it is the address Google verified", async () => {
        // A new account made from a Google sign-in.
        const created = await googleFinish(await googleToken("google@example.test"));
        expect(created.status).toBe(200);
        expect(created.data.result).toBe("created");
        expect(await flag(created.data.customer_id)).toEqual({
          email: "google@example.test",
          confirmed: true,
          holder: true,
        });
        expect(await rowOf(created.data.customer_id)).toMatchObject({ source: "google" });
        // No confirm-your-email link for it.
        expect(sentTo("google@example.test")).toHaveLength(0);

        // An account with a connected Google login of the same address: confirmed at sign-in.
        const same = await signUp("01711158811", "same@example.test");
        const linked = await googleFinish(await googleToken("same@example.test", same.id));
        expect(linked.data.result).toBe("existing");
        expect((await flag(same.id)).confirmed).toBe(true);

        // The Google login has another address: the account's typed email stays unconfirmed.
        const differs = await signUp("01711158812", "typed-other@example.test");
        const other = await googleFinish(await googleToken("mine@example.test", differs.id));
        expect(other.data.result).toBe("existing");
        expect((await flag(differs.id)).confirmed).toBe(false);

        // An address Google has not verified confirms nothing.
        const unverified = await signUp("01711158813", "unverified@example.test");
        await googleFinish(await googleToken("unverified@example.test", unverified.id, false));
        expect((await flag(unverified.id)).confirmed).toBe(false);
      });

      it("order emails are not gated: an unconfirmed customer still gets the order email", async () => {
        const email = "orders@example.test";
        const me = await signUp("01711158814", email);
        expect((await flag(me.id)).confirmed).toBe(false);
        await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: `Bearer ${me.token}`,
          email,
        });
        const mails = await waitForSent(email, 2);
        expect(mails.map((m) => m.subject)).toEqual([
          "Confirm your email address",
          expect.stringMatching(/order/i),
        ]);
        expect((await flag(me.id)).confirmed).toBe(false);
      });

      it("the one-time migration confirms existing customers who ordered with the address, use Google with it, or changed to it by link", async () => {
        const container = getContainer();
        const order = (who: { token: string }, email: string) =>
          placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            authorization: `Bearer ${who.token}`,
            email,
          });
        const ordered = await signUp("01711158821", "ordered@example.test");
        await order(ordered, "ordered@example.test");
        // Ordered, but with another address than the account's.
        const elsewhere = await signUp("01711158822", "elsewhere@example.test");
        await order(elsewhere, "work@example.test");
        const google = await signUp("01711158823", "g-same@example.test");
        await googleToken("g-same@example.test", google.id);
        const googleOther = await signUp("01711158824", "g-typed@example.test");
        await googleToken("g-real@example.test", googleOther.id);
        const changed = await signUp("01711158825", "changed@example.test");
        await pg().raw(
          `insert into email_change_token
             (id, customer_id, token_hash, old_email, new_email, expires_at, consumed_at)
           values ('emchg_test', ?, 'hash', 'old@example.test', 'changed@example.test', now(), now())`,
          [changed.id],
        );
        const nothing = await signUp("01711158826", "nothing@example.test");
        // A guest order: a customer row without an account.
        await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          email: "guest@example.test",
        });

        // As on the day of the deploy: the table is new and empty.
        await pg().raw(`delete from customer_email_confirmation`);
        await pg().raw(CONFIRM_EXISTING_CUSTOMERS_SQL);

        const { rows } = await pg().raw(
          `select customer_id, email, source, confirmed_at from customer_email_confirmation`,
        );
        const bySource = Object.fromEntries(rows.map((r) => [r.customer_id, r.source]));
        expect(bySource).toEqual({
          [ordered.id]: "order",
          [google.id]: "google",
          [changed.id]: "email_change",
        });
        expect(rows.every((r) => r.confirmed_at)).toBe(true);
        expect((await flag(ordered.id)).confirmed).toBe(true);
        for (const who of [elsewhere, googleOther, nothing]) {
          expect((await flag(who.id)).confirmed).toBe(false);
        }

        // Again: nothing more.
        await pg().raw(CONFIRM_EXISTING_CUSTOMERS_SQL);
        expect((await pg().raw(`select 1 from customer_email_confirmation`)).rows).toHaveLength(3);

        // Those left out confirm through the link.
        expect((await ask(nothing)).data).toEqual({ status: "sent" });
        const token = tokenIn(sentTo("nothing@example.test").at(-1)!.text);
        expect((await complete(token)).status).toBe(200);
        expect((await flag(nothing.id)).confirmed).toBe(true);
      });

      it("a half-filled row is refused by the table: the confirmed part and the link part are each whole or empty", async () => {
        const insert = (id: string, columns: string, values: string) =>
          pg().raw(
            `insert into customer_email_confirmation (id, customer_id, ${columns})
             values ('${id}', 'cus_${id}', ${values})`,
          );
        await expect(insert("half1", "email", "'a@example.test'")).rejects.toThrow(
          /customer_email_confirmation_confirmed_check/,
        );
        await expect(
          insert("half2", "email, confirmed_at", "'a@example.test', now()"),
        ).rejects.toThrow(/customer_email_confirmation_confirmed_check/);
        await expect(insert("half3", "token_hash", "'hash'")).rejects.toThrow(
          /customer_email_confirmation_token_check/,
        );
        await expect(
          insert("half4", "token_hash, token_expires_at", "'hash', now()"),
        ).rejects.toThrow(/customer_email_confirmation_token_check/);
        await insert("whole", "email, confirmed_at, source", "'a@example.test', now(), 'link'");
        await insert(
          "link",
          "token_hash, token_email, token_expires_at",
          "'hash', 'a@example.test', now()",
        );
      });

      it("the nightly job clears a link that expired unused; a pending link and a confirmed address stay", async () => {
        const container = getContainer();
        const expired = await signUp("01711158831", "expired@example.test");
        const pending = await signUp("01711158832", "pending@example.test");
        const both = await signUp("01711158833", "both@example.test");
        const token = tokenIn(sentTo("pending@example.test")[0]!.text);
        // `both`: a confirmed address, then a link asked for after an email change that expired.
        await confirmCustomerEmail(container, both.id, "both@example.test", "link");
        await pg().raw(
          `update customer_email_confirmation
              set token_hash = 'old-hash', token_email = 'next@example.test',
                  token_expires_at = now() - interval '1 minute'
            where customer_id = ?`,
          [both.id],
        );
        await pg().raw(
          `update customer_email_confirmation set token_expires_at = now() - interval '1 minute'
            where customer_id = ?`,
          [expired.id],
        );

        expect(await clearExpiredEmailConfirmLinks(container)).toBe(2);
        expect(await clearExpiredEmailConfirmLinks(container)).toBe(0);
        const { rows } = await pg().raw(
          `select customer_id, email, token_hash, token_email, token_expires_at
             from customer_email_confirmation where customer_id in (?, ?)`,
          [expired.id, both.id],
        );
        const cleared = { token_hash: null, token_email: null, token_expires_at: null };
        expect(rows).toEqual(
          expect.arrayContaining([
            { customer_id: expired.id, email: null, ...cleared },
            { customer_id: both.id, email: "both@example.test", ...cleared },
          ]),
        );
        expect((await flag(both.id)).confirmed).toBe(true);
        // The pending link still works.
        expect((await complete(token)).status).toBe(200);
        expect((await flag(pending.id)).confirmed).toBe(true);
      });
    });
  },
});
