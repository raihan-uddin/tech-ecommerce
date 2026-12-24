import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { confirmCustomerEmail } from "../../src/lib/email-confirmation";
import { joinAuditId, joinGuestOrders } from "../../src/lib/order-join";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";

jest.setTimeout(300 * 1000);

// Orders placed without signing in join the account of the same customer (issue 2112): only
// with the email its holder confirmed AND the same mobile number, once in an order's life, never
// while a change is open on it, and never an order staff moved or a customer that was erased.

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const PASSWORD = ["t", "join", "Z9"].join("-");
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
      /** The join runs after the answer is sent: wait until the order is the customer's. */
      async function joined(orderId: string, customerId: string) {
        for (let i = 0; i < 100 && (await ownerOf(orderId)) !== customerId; i++) {
          await new Promise((r) => setTimeout(r, 100));
        }
        return (await ownerOf(orderId)) === customerId;
      }
      const join = (customerId: string) => joinGuestOrders(getContainer(), customerId, "sign_in");
      const auditOf = async (orderId: string) =>
        (
          await pg().raw(
            `select id, action, actor_role, before, after from audit_entry
              where entity_id = ? and action = 'order.joined_account'`,
            [orderId],
          )
        ).rows;
      /** The link of the newest confirmation email to this address. */
      const linkTo = async (email: string, n: number) =>
        tokenIn((await waitForSent(email, n))[n - 1]!.text);
      const confirm = (token: string, config: object = { headers: store, ...ok }) =>
        api.post("/store/customers/email-confirm", { token }, config);

      it("joins once the holder confirms the email while signed in; capitals and +880 are the same; only the owner changes", async () => {
        const email = "buyer@example.test";
        const orderId = await guestOrder("Buyer@Example.test", "+8801711211201");
        const guest = await ownerOf(orderId);
        expect(guest).toBeTruthy();

        const me = await signUp("01711211201", email);
        // Not confirmed: nothing joins, not at a sign-in either.
        expect(await join(me.id)).toEqual([]);
        const mine = () => api.get("/store/orders", me.auth);
        expect((await mine()).data.orders).toHaveLength(0);

        const done = await confirm(await linkTo(email, 1), me.auth);
        expect(done.data).toEqual({ ok: true, kind: "confirmed", holder: true });
        expect(await joined(orderId, me.id)).toBe(true);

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
          after: { customer_id: me.id, trigger: "email_confirmed" },
        });
        expect(JSON.stringify(entry)).not.toMatch(/example\.test|017112/);

        // The order keeps its email; the guest's customer record stays.
        const { rows } = await pg().raw(
          `select o.email, (select count(*)::int from customer g
                             where g.id = ? and g.deleted_at is null) as guests
             from "order" o where o.id = ?`,
          [guest, orderId],
        );
        expect(rows[0]).toEqual({ email: "buyer@example.test", guests: 1 });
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
        expect(await joined(orderId, me.id)).toBe(true);

        // A later link opened signed out does not take the holder's confirmation away.
        const later = await guestOrder(email, "01711211202");
        await pg().raw(
          `update customer_email_confirmation set confirmed_at = null, email = null, source = null
            where customer_id = ?`,
          [me.id],
        );
        expect((await ask()).data).toEqual({ status: "sent" });
        expect((await confirm(await linkTo(email, 4))).data).toMatchObject({ holder: false });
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
        expect(await joined(hereOrder, here.id)).toBe(true);
        expect((await auditOf(hereOrder))[0]).toMatchObject({
          after: { trigger: "email_confirmed" },
        });

        const away = await signUp("01711211205", "old-away@example.test");
        const awayOrder = await guestOrder("new-away@example.test", "01711211205");
        expect((await change(away, "new-away@example.test")).status).toBe(200);
        expect((await confirm(await linkTo("new-away@example.test", 1))).status).toBe(200);
        // Every session ended with the change: signing in again joins nothing.
        expect((await login(away.phone)).status).toBe(200);
        expect(await join(away.id)).toEqual([]);
        expect(await ownerOf(awayOrder)).not.toBe(away.id);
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
        expect(await joined(orderId, me.id)).toBe(true);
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

      it("a sign-in joins an order placed later while signed out", async () => {
        const me = await holder("01711211208", "later@example.test");
        const orderId = await guestOrder("later@example.test", "01711211208");
        expect(await ownerOf(orderId)).not.toBe(me.id);
        const signedIn = await login(me.phone);
        expect(signedIn.status).toBe(200);
        expect(await joined(orderId, me.id)).toBe(true);
        expect((await auditOf(orderId))[0]).toMatchObject({ after: { trigger: "sign_in" } });
      });

      it("a signed-in customer who completes a guest's cart finds the order in the account (issue 2055), with the same email and number only", async () => {
        const me = await holder("01711211209", "paying@example.test");
        const cartOf = async (orderId: string) =>
          (await pg().raw(`select cart_id from order_cart where order_id = ?`, [orderId])).rows[0]!
            .cart_id as string;
        // The order exists already (as after a gateway's notification); the shopper comes back
        // signed in and the storefront completes the cart again.
        const orderId = await guestOrder("paying@example.test", "01711211209");
        const again = await api.post(`/store/carts/${await cartOf(orderId)}/complete`, {}, me.auth);
        expect(again.status).toBe(200);
        expect(again.data.order.id).toBe(orderId);
        expect(await joined(orderId, me.id)).toBe(true);
        expect((await auditOf(orderId))[0]).toMatchObject({ after: { trigger: "order_placed" } });

        // Another email typed at checkout: holding the cart is not enough.
        const typed = await guestOrder("typed@example.test", "01711211209");
        const other = await api.post(`/store/carts/${await cartOf(typed)}/complete`, {}, me.auth);
        expect(other.status).toBe(200);
        expect(await join(me.id)).toEqual([]);
        expect(await ownerOf(typed)).not.toBe(me.id);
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

        expect(await join(me.id)).toEqual([open]);
        expect(await ownerOf(moved)).not.toBe(me.id);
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
        expect(await join(me.id)).toEqual([]);
        expect(await ownerOf(orderId)).toBe(guest);
        expect(await auditOf(orderId)).toHaveLength(0);
        release();
        await erase;
        expect(await join(me.id)).toEqual([orderId]);
      });
    });
  },
});
