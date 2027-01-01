import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { confirmCustomerEmail } from "../../src/lib/email-confirmation";
import { joinAuditId, joinGuestOrders } from "../../src/lib/order-join";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";
import { eraseCustomer } from "../helpers/erase";
import { staffUser } from "../helpers/staff";

jest.setTimeout(300 * 1000);

// The rules alone, one run at a time: what starts a run is in order-join-live.spec.ts.
jest.mock("../../src/lib/order-join", () => ({
  ...jest.requireActual("../../src/lib/order-join"),
  joinInBackground: () => undefined,
  accountOfGuestOrder: async () => null,
}));

// Orders placed without signing in join the account of the same customer (issue 2112): only
// with the email its holder confirmed AND the same mobile number, once in an order's life, never
// while a change is open on it, and never an order staff moved or a customer that was erased.

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PASSWORD = ["t", "join", "spec", "Z9"].join("-");
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const tokenIn = (text: string) =>
  new URLSearchParams(new URL(text.match(/https?:\/\/\S+/)![0]).hash.slice(1)).get("token")!;

type Rows = Record<string, unknown>[];
type Trx = { raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Rows }> };
type Pg = Trx & { transaction: <T>(fn: (trx: Trx) => Promise<T>) => Promise<T> };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("orders placed without signing in join the account (issue 2112)", () => {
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

      const pg = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as Pg;
      const sentTo = (email: string) => brevo.sent.filter((m) => m.to === email);
      async function waitForSent(email: string, n = 1) {
        for (let i = 0; i < 100 && sentTo(email).length < n; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        return sentTo(email);
      }

      const login = (phone: string) =>
        api.post("/auth/customer/phonepass", { identifier: phone, password: PASSWORD }, ok);

      async function signUp(phone: string, email: string) {
        const reg = await api.post(
          "/auth/customer/phonepass/register",
          { phone, password: PASSWORD, email },
          ok,
        );
        expect(reg.status).toBe(200);
        const created = await api.post(
          "/store/customers",
          { first_name: "Rahim", last_name: "Uddin", email },
          { headers: { ...store, ...bearer(reg.data.token) }, ...ok },
        );
        expect(created.status).toBe(200);
        await waitForSent(email);
        const token = (await login(phone)).data.token as string;
        return {
          id: created.data.customer.id as string,
          phone,
          email,
          auth: { headers: { ...store, ...bearer(token) }, ...ok },
        };
      }
      /** An account whose holder confirmed its email (as the link opened while signed in does). */
      async function holder(phone: string, email: string) {
        const me = await signUp(phone, email);
        await confirmCustomerEmail(getContainer(), me.id, email, "link", true);
        return me;
      }
      const guestOrder = async (email: string | null, phone: string) =>
        (
          await placeOrder(api, getContainer(), {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            email,
            address: { phone },
          })
        ).order.id;
      const ownerOf = async (orderId: string) =>
        (await pg().raw(`select customer_id from "order" where id = ?`, [orderId])).rows[0]!
          .customer_id as string | null;
      const join = (customerId: string) => joinGuestOrders(getContainer(), customerId, "sign_in");
      const auditOf = async (orderId: string) =>
        (
          await pg().raw(
            `select id, action, actor_role, before, after from audit_entry
              where entity_id = ? and action = 'order.joined_account'`,
            [orderId],
          )
        ).rows;
      /** The link of the nth email with a link to confirm that this address got. */
      async function linkTo(email: string, n: number) {
        const links = () => sentTo(email).filter((m) => m.text.includes("#token="));
        for (let i = 0; i < 100 && links().length < n; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        return tokenIn(links()[n - 1]!.text);
      }
      const confirm = (token: string, config: object = { headers: store, ...ok }) =>
        api.post("/store/customers/email-confirm", { token }, config);

      it("joins once the holder confirms the email while signed in; capitals and +880 are the same; only the owner changes", async () => {
        const email = "buyer@example.test";
        const orderId = await guestOrder("Buyer@Example.test", "+8801711211201");
        const guest = await ownerOf(orderId);
        expect(guest).toBeTruthy();

        const me = await signUp("01711211201", email);
        // Not confirmed: nothing joins.
        expect(await join(me.id)).toEqual([]);
        const mine = () => api.get("/store/orders", me.auth);
        expect((await mine()).data.orders).toHaveLength(0);

        const done = await confirm(await linkTo(email, 1), me.auth);
        expect(done.data).toEqual({ ok: true, kind: "confirmed", holder: true });
        expect(await join(me.id)).toEqual([orderId]);
        expect(await ownerOf(orderId)).toBe(me.id);

        const listed = (await mine()).data.orders as { id: string }[];
        expect(listed.map((o) => o.id)).toEqual([orderId]);
        expect((await api.get(`/store/orders/${orderId}`, me.auth)).status).toBe(200);

        // The activity log: ids and the trigger, no email or phone.
        const [entry, ...more] = await auditOf(orderId);
        expect(more).toHaveLength(0);
        expect(entry).toMatchObject({
          id: joinAuditId(orderId),
          actor_role: "customer",
          before: { customer_id: guest },
          after: { customer_id: me.id, trigger: "sign_in" },
        });
        expect(JSON.stringify(entry)).not.toMatch(/example\.test|017112/);

        // The order keeps its email; the guest's customer record stays.
        const { rows } = await pg().raw(
          `select o.email, (select count(*)::int from customer g
                             where g.id = ? and g.deleted_at is null) as guests
             from "order" o where o.id = ?`,
          [guest, orderId],
        );
        expect(String(rows[0]!.email).toLowerCase()).toBe("buyer@example.test");
        expect(rows[0]!.guests).toBe(1);
        // Nothing is left to join.
        expect(await join(me.id)).toEqual([]);
      });

      it("a link opened signed out, or signed in to another account, joins nothing; the holder's own confirmation then does", async () => {
        const email = "elsewhere@example.test";
        const orderId = await guestOrder(email, "01711211202");
        const me = await signUp("01711211202", email);
        const other = await holder("01711211203", "other@example.test");

        // Opened without a sign-in: confirmed for quotations and alerts, not for orders.
        const out = await confirm(await linkTo(email, 1));
        expect(out.data).toEqual({ ok: true, kind: "confirmed", holder: false });
        expect((await login(me.phone)).status).toBe(200);
        expect(await join(me.id)).toEqual([]);
        expect(await ownerOf(orderId)).not.toBe(me.id);

        // Opened by somebody signed in to another account.
        const ask = () => api.post("/store/customers/me/email-confirmation", {}, me.auth);
        expect((await ask()).data).toEqual({ status: "sent" });
        const stranger = await confirm(await linkTo(email, 2), other.auth);
        expect(stranger.data).toMatchObject({ holder: false });
        expect(await join(me.id)).toEqual([]);
        expect(await join(other.id)).toEqual([]);

        // Opened in the account's own browser.
        expect((await ask()).data).toEqual({ status: "sent" });
        const own = await confirm(await linkTo(email, 3), me.auth);
        expect(own.data).toMatchObject({ holder: true });
        expect(await join(me.id)).toEqual([orderId]);

        // A confirmation from somewhere else does not take the holder's confirmation away.
        const later = await guestOrder(email, "01711211202");
        await confirmCustomerEmail(getContainer(), me.id, email, "link");
        expect(await join(me.id)).toEqual([later]);
      });

      it("an email change: the link opened while signed in counts, opened elsewhere it does not", async () => {
        const change = (who: { auth: object }, to: string) =>
          api.post(
            "/store/customers/me/email",
            { current_password: PASSWORD, new_email: to },
            who.auth,
          );
        const here = await signUp("01711211204", "old-here@example.test");
        const hereOrder = await guestOrder("new-here@example.test", "01711211204");
        expect((await change(here, "new-here@example.test")).status).toBe(200);
        const done = await confirm(await linkTo("new-here@example.test", 1), here.auth);
        expect(done.data).toMatchObject({ ok: true, kind: "changed" });
        expect(await join(here.id)).toEqual([hereOrder]);

        // The holder of the old address: what was confirmed for it does not count for the new
        // one, and the old one is not the account's email any more.
        const away = await holder("01711211205", "old-away@example.test");
        const awayOrder = await guestOrder("new-away@example.test", "01711211205");
        expect((await change(away, "new-away@example.test")).status).toBe(200);
        expect((await confirm(await linkTo("new-away@example.test", 1))).status).toBe(200);
        const oldOrder = await guestOrder("old-away@example.test", "01711211205");
        // Every session ended with the change: signing in again joins nothing.
        expect((await login(away.phone)).status).toBe(200);
        expect(await join(away.id)).toEqual([]);
        for (const id of [awayOrder, oldOrder]) expect(await ownerOf(id)).not.toBe(away.id);
        // The old address is not kept.
        const kept = await pg().raw(
          `select email, holder_email from customer_email_confirmation where customer_id = ?`,
          [away.id],
        );
        expect(kept.rows).toEqual([{ email: "new-away@example.test", holder_email: null }]);
      });

      it("an account confirmed only by an earlier order joins nothing until its holder confirms", async () => {
        const email = "ordered@example.test";
        const orderId = await guestOrder(email, "01711211206");
        const me = await signUp("01711211206", email);
        await confirmCustomerEmail(getContainer(), me.id, email, "order");
        expect(await join(me.id)).toEqual([]);

        // The link is sent although the email counts as confirmed.
        const asked = await api.post("/store/customers/me/email-confirmation", {}, me.auth);
        expect(asked.data).toEqual({ status: "sent" });
        await confirm(await linkTo(email, 2), me.auth);
        expect(await join(me.id)).toEqual([orderId]);
      });

      it("never on the email or the mobile number alone, and never without an email", async () => {
        const me = await holder("01711211207", "both@example.test");
        const emailOnly = await guestOrder("both@example.test", "01711211299");
        const phoneOnly = await guestOrder("someone@example.test", "01711211207");
        const noEmail = await guestOrder(null, "01711211207");
        expect(await join(me.id)).toEqual([]);
        for (const id of [emailOnly, phoneOnly, noEmail]) {
          expect(await ownerOf(id)).not.toBe(me.id);
          expect(await auditOf(id)).toHaveLength(0);
        }
      });

      it("two runs at the same moment join an order once; an order joins once in its life", async () => {
        const me = await holder("01711211210", "twice@example.test");
        const orderId = await guestOrder("twice@example.test", "01711211210");
        const guest = await ownerOf(orderId);
        const runs = await Promise.all([join(me.id), join(me.id), join(me.id)]);
        expect(runs.flat()).toEqual([orderId]);
        expect(await ownerOf(orderId)).toBe(me.id);
        expect(await auditOf(orderId)).toHaveLength(1);

        // Moved back to the guest (what an undo by staff does): it does not join again.
        await pg().raw(`update "order" set customer_id = ? where id = ?`, [guest, orderId]);
        expect(await join(me.id)).toEqual([]);
        expect(await ownerOf(orderId)).toBe(guest);
      });

      it("an order with an open change waits; an order staff moved to a customer never joins", async () => {
        const me = await holder("01711211211", "change@example.test");
        const orders = getContainer().resolve(Modules.ORDER);
        const open = await guestOrder("change@example.test", "01711211211");
        const change = await orders.createOrderChange({ order_id: open });
        expect(await join(me.id)).toEqual([]);
        expect(await ownerOf(open)).not.toBe(me.id);
        await orders.cancelOrderChange(change.id);

        const moved = await guestOrder("change@example.test", "01711211211");
        const transfer = await orders.createOrderChange({
          order_id: moved,
          change_type: "transfer",
        });
        await pg().raw(`update order_change set status = 'confirmed' where id = ?`, [transfer.id]);

        // The newer order can never join: it does not take the one place of this run.
        expect(await joinGuestOrders(getContainer(), me.id, "sign_in", 1)).toEqual([open]);
        expect(await ownerOf(moved)).not.toBe(me.id);
      });

      it("an account with a Google login for another address joins nothing", async () => {
        const email = "google-other@example.test";
        const me = await holder("01711211218", email);
        const orderId = await guestOrder(email, "01711211218");
        const auth = getContainer().resolve(Modules.AUTH);
        const login = (entity_id: string, address: string) =>
          auth.createAuthIdentities({
            app_metadata: { customer_id: me.id },
            provider_identities: [
              {
                provider: "google",
                entity_id,
                user_metadata: { email: address, email_verified: true },
              },
            ],
          });
        await login("g-join-other", "someone@example.test");
        expect(await join(me.id)).toEqual([]);
        expect(await ownerOf(orderId)).not.toBe(me.id);

        // Only a Google login for the account's own email is left.
        await pg().raw(`delete from provider_identity where entity_id = 'g-join-other'`);
        await login("g-join-own", "Google-Other@example.test");
        expect(await join(me.id)).toEqual([orderId]);
      });

      it("while an email change waits for its link nothing joins", async () => {
        const me = await holder("01711211219", "stays@example.test");
        const orderId = await guestOrder("stays@example.test", "01711211219");
        const asked = await api.post(
          "/store/customers/me/email",
          { current_password: PASSWORD, new_email: "next@example.test" },
          me.auth,
        );
        expect(asked.status).toBe(200);
        expect(await join(me.id)).toEqual([]);

        // The link ran out unused: the account keeps its email.
        await pg().raw(`update email_change_token set expires_at = now() where customer_id = ?`, [
          me.id,
        ]);
        expect(await join(me.id)).toEqual([orderId]);
      });

      it("two guests with one mobile number and two emails: only the account's own email joins", async () => {
        const me = await holder("01711211220", "first@example.test");
        const mine = await guestOrder("first@example.test", "01711211220");
        const theirs = await guestOrder("second@example.test", "01711211220");
        const guest = await ownerOf(theirs);
        expect(await join(me.id)).toEqual([mine]);
        expect(await ownerOf(theirs)).toBe(guest);
      });

      it("the mobile number changed: orders with the new number join, the old number counts no more", async () => {
        const me = await holder("01711211221", "number@example.test");
        const joined = await guestOrder("number@example.test", "01711211221");
        expect(await join(me.id)).toEqual([joined]);

        const withOld = await guestOrder("number@example.test", "01711211221");
        const withNew = await guestOrder("number@example.test", "01711211222");
        await pg().raw(`update customer set phone = '01711211222' where id = ?`, [me.id]);
        expect(await join(me.id)).toEqual([withNew]);
        expect(await ownerOf(withOld)).not.toBe(me.id);
        // What joined before stays.
        expect(await ownerOf(joined)).toBe(me.id);
      });

      it("the erase of the account covers a joined order and its checkout; nothing joins it afterwards", async () => {
        await seedRoles(getContainer());
        const owner = await staffUser(getContainer(), "owner");
        const email = "gone@example.test";
        const me = await holder("01711211223", email);
        const orderId = await guestOrder(email, "01711211223");
        expect(await join(me.id)).toEqual([orderId]);
        const cancelled = await api.post(
          `/admin/orders/${orderId}/cancel`,
          {},
          { headers: owner.headers },
        );
        expect(cancelled.status).toBe(200);
        expect((await eraseCustomer(api, me.id, owner.headers)).status).toBe(200);

        const { rows } = await pg().raw(
          `select o.email, oa.phone, oa.address_1, c.email as cart_email,
                  ca.phone as cart_phone, ca.address_1 as cart_address
             from "order" o
             left join order_address oa on oa.id = o.shipping_address_id
             join order_cart oc on oc.order_id = o.id
             join cart c on c.id = oc.cart_id
             left join cart_address ca on ca.id = c.shipping_address_id
            where o.id = ?`,
          [orderId],
        );
        expect(rows).toHaveLength(1);
        expect(Object.values(rows[0]!).filter((v) => v !== null)).toEqual([]);

        const later = await guestOrder(email, "01711211223");
        expect(await join(me.id)).toEqual([]);
        expect(await ownerOf(later)).not.toBe(me.id);
      });

      it("an order of another account never moves; two accounts with one email or number get nothing", async () => {
        const me = await holder("01711211212", "mine@example.test");
        const other = await holder("01711211213", "theirs@example.test");
        // The other customer ordered while signed in, with my email and number typed in.
        const { order } = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          authorization: (other.auth.headers as Record<string, string>).authorization,
          email: "mine@example.test",
          address: { phone: "01711211212" },
        });
        expect(await join(me.id)).toEqual([]);
        expect(await ownerOf(order.id)).toBe(other.id);

        // A second account that has my mobile number, or my email in other capitals.
        const orderId = await guestOrder("mine@example.test", "01711211212");
        await pg().raw(`update customer set phone = '01711211212' where id = ?`, [other.id]);
        expect(await join(me.id)).toEqual([]);
        expect(await join(other.id)).toEqual([]);
        await pg().raw(
          `update customer set phone = '01711211213', email = 'Mine@Example.test' where id = ?`,
          [other.id],
        );
        expect(await join(me.id)).toEqual([]);
        await pg().raw(`update customer set email = 'theirs@example.test' where id = ?`, [
          other.id,
        ]);
        expect(await join(me.id)).toEqual([orderId]);
      });

      it("a second account gets the email or the number while a run is going: the order does not join", async () => {
        const me = await holder("01711211215", "midrun@example.test");
        const other = await signUp("01711211216", "midrun-other@example.test");
        const orderId = await guestOrder("midrun@example.test", "01711211215");
        const guest = await ownerOf(orderId);
        const change = (column: "phone" | "email", value: string) =>
          pg().raw(`update customer set ${column} = ? where id = ?`, [value, other.id]);

        for (const [column, mine, own] of [
          ["phone", me.phone, other.phone],
          ["email", "MidRun@example.test", other.email],
        ] as const) {
          // The guest's row is held: the run has made its first check and waits before the order.
          let run!: Promise<string[]>;
          await pg().transaction(async (trx) => {
            await trx.raw(`select 1 from customer where id = ? for update`, [guest]);
            run = join(me.id);
            const waiting = async () =>
              (
                await pg().raw(
                  `select 1 from pg_stat_activity
                    where datname = current_database() and wait_event_type = 'Lock'
                      and query like 'select 1 from customer where id in%'`,
                )
              ).rows.length;
            for (let i = 0; i < 100 && !(await waiting()); i++) {
              await new Promise((r) => setTimeout(r, 20));
            }
            expect(await waiting()).toBe(1);
            await change(column, mine);
          });
          expect(await run).toEqual([]);
          expect(await ownerOf(orderId)).toBe(guest);
          await change(column, own);
        }
        // Nobody else has them any more: the next run joins it.
        expect(await join(me.id)).toEqual([orderId]);
      });

      it("an erased customer never joins or is joined; a customer row that is locked makes the join wait for the next run", async () => {
        const me = await holder("01711211214", "erase@example.test");
        const orderId = await guestOrder("erase@example.test", "01711211214");
        const guest = await ownerOf(orderId);
        const erasedAt = JSON.stringify({ erased_at: new Date().toISOString() });
        const mark = (id: string | null, metadata: string | null) =>
          pg().raw(`update customer set metadata = ?::jsonb where id = ?`, [metadata, id]);

        await mark(guest, erasedAt);
        expect(await join(me.id)).toEqual([]);
        await mark(guest, null);
        await mark(me.id, erasedAt);
        expect(await join(me.id)).toEqual([]);
        await mark(me.id, null);

        // An erase holds the customer's row while it works: the join gives up on that order
        // and writes nothing.
        let release!: () => void;
        const held = new Promise<void>((resolve) => (release = resolve));
        let locked!: () => void;
        const isLocked = new Promise<void>((resolve) => (locked = resolve));
        const erase = pg().transaction(async (trx) => {
          await trx.raw(`select 1 from customer where id = ? for update`, [guest]);
          locked();
          await held;
        });
        await isLocked;
        // The log names the Postgres code only: knex's message carries the SQL and its values.
        const logger = getContainer().resolve(ContainerRegistrationKeys.LOGGER);
        const warn = jest.spyOn(logger, "warn");
        expect(await join(me.id)).toEqual([]);
        const joinLines = warn.mock.calls
          .map((c) => String(c[0]))
          .filter((m) => m.startsWith("order join"));
        expect(joinLines).toEqual([`order join: ${orderId} skipped: 55P03`]);
        warn.mockRestore();
        expect(await ownerOf(orderId)).toBe(guest);
        expect(await auditOf(orderId)).toHaveLength(0);
        release();
        await erase;
        expect(await join(me.id)).toEqual([orderId]);
      });
    });
  },
});
