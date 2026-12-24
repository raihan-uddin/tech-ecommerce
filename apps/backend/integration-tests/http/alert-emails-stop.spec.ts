import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";

import {
  retryFailedEmails,
  sweepPriceAlerts,
  sweepStockAlerts,
} from "../../src/jobs/retry-failed-emails";
import {
  ALERT_EMAILS_PER_DAY,
  moveAlert,
  NEW_GUEST_ALERTS_PER_DAY,
} from "../../src/lib/alert-emails";
import { stoppedEmails, stopToken } from "../../src/lib/email-opt-out";
import { erasePersonalData } from "../../src/lib/personal-data";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { recordPricePoints } from "../../src/lib/price-history";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo, stopEmails } from "../helpers/email";
import { confirmEmail } from "../helpers/email-confirmation";

jest.setTimeout(240 * 1000);

// Alert emails follow the stop list and the daily limits (issue 1718), for guests and accounts.

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const EMAIL = "someone@example.test";
const DAY_MS = 86_400_000;
/** The retry job as it runs `min` minutes from now. */
const inMinutes = (min: number) => new Date(Date.now() + min * 60_000);

type Pg = { raw: (sql: string, bindings?: unknown[]) => Promise<unknown> };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("alert emails: stop list and daily limits (issue 1718)", () => {
      let store: Record<string, string>;
      let demand: DemandModuleService;
      let brevo: ReturnType<typeof mockBrevo>;
      /** Six products at 2850 whose stock is not tracked, so they count as in stock. */
      let variants: { id: string; product_id: string }[];
      const storefrontUrl = process.env.STOREFRONT_URL;

      afterEach(() => {
        jest.restoreAllMocks();
        if (storefrontUrl === undefined) delete process.env.STOREFRONT_URL;
        else process.env.STOREFRONT_URL = storefrontUrl;
      });

      beforeEach(async () => {
        resetRateLimits();
        brevo = mockBrevo();
        process.env.STOREFRONT_URL = "https://shop.example.test";
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        store = { "x-publishable-api-key": seeded.publishableKey };
        demand = container.resolve(DEMAND_MODULE);
        await configureEmail(container);
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [1, 2, 3, 4, 5, 6].map((n) => ({
              title: `Camera ${n}`,
              status: ProductStatus.PUBLISHED,
              sales_channels: [{ id: seeded.salesChannelId }],
              options: [{ title: "Default", values: ["Default"] }],
              variants: [
                {
                  title: "Default",
                  options: { Default: "Default" },
                  manage_inventory: false,
                  prices: [{ currency_code: "bdt", amount: 2850 }],
                },
              ],
            })),
          },
        });
        variants = result.map((p) => ({ id: p.variants[0]!.id, product_id: p.id }));
        // New products get their first price point in the background, and that hands over the price
        // alerts due then. Done here (calls run one after another), so it can't take a test's alerts.
        await recordPricePoints(
          container,
          result.map((p) => p.id),
        );
      });

      const pg = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as Pg;
      const post = (path: string, body: object, headers: object = store) =>
        api.post(path, body, { headers, ...ok });
      const stockAlert = (n: number, headers?: object, email = EMAIL) =>
        post("/store/demand/alerts", { variant_id: variants[n]!.id, email }, headers);
      const priceAlert = (n: number, target_amount: number, headers?: object, email = EMAIL) =>
        post(
          "/store/demand/price-alerts",
          { variant_id: variants[n]!.id, email, target_amount },
          headers,
        );
      /** An alert that is already due: its target is the price now. */
      const duePrice = (n: number, over: object = {}) =>
        demand.createPriceAlerts({
          variant_id: variants[n]!.id,
          product_id: variants[n]!.product_id,
          email: EMAIL,
          target_amount: 2850,
          ...over,
        });
      const statuses = async () =>
        [...(await demand.listStockAlerts({})), ...(await demand.listPriceAlerts({}))]
          .map((a) => `${a.customer_id ? "account" : "guest"} ${a.status}`)
          .sort();

      const emailRows = async () =>
        (await getContainer().resolve(Modules.NOTIFICATION).listNotifications({})) as unknown as {
          status: string;
          data?: { _attempts?: number };
        }[];

      /** The scheduled sweeps, then waits until every email they queued was tried. */
      async function sweep() {
        const container = getContainer();
        await sweepStockAlerts(container);
        await sweepPriceAlerts(container);
        for (let last = "", same = 0, i = 0; i < 100 && same < 5; i++) {
          await new Promise((r) => setTimeout(r, 100));
          const now = `${brevo.sent.length} ${(await statuses()).join()}`;
          const trying = (await emailRows()).some((n) => n.status === "pending");
          same = now === last && !trying ? same + 1 : 0;
          last = now;
        }
      }

      async function member(phone: string) {
        const word = ["alerts", "1718", "Z"].join("-");
        const { data } = await post("/auth/customer/phonepass/register", {
          phone,
          password: word,
        });
        await post(
          "/store/customers",
          { email: EMAIL },
          { ...store, authorization: `Bearer ${data.token as string}` },
        );
        for (let i = 0; i < 100 && !brevo.sent.length; i++) {
          await new Promise((r) => setTimeout(r, 50));
        }
        brevo.sent.length = 0; // the registration's confirm link
        await confirmEmail(getContainer(), EMAIL);
        const login = await post("/auth/customer/phonepass", { identifier: phone, password: word });
        return { ...store, authorization: `Bearer ${login.data.token as string}` };
      }

      /** Both kinds of alert of one account, their emails cut off by an outage; then it moves. */
      async function movedInOutage(phone: string, next: string, confirmed = true) {
        const me = await member(phone);
        brevo.down = true;
        expect((await stockAlert(0, me)).status).toBe(201);
        const customer_id = (await demand.listStockAlerts({}))[0]!.customer_id!;
        await duePrice(1, { customer_id });
        await sweep();
        expect(await statuses()).toEqual(["account sending", "account sending"]);
        await pg().raw(`update customer set email = ? where email = ?`, [next, EMAIL]);
        if (confirmed) await confirmEmail(getContainer(), next);
        brevo.down = false;
        return { me, customer_id };
      }
      /** Each of the two ended at the old address and waits at the new one. */
      const MOVED = ["account active", "account active", "account cancelled", "account cancelled"];

      const linkToken = (text: string) =>
        /https:\/\/shop\.example\.test\/email-preferences#token=(\S+)/.exec(text)?.[1] ?? "";
      const alertMails = () =>
        brevo.sent.filter((m) => /^(Back in stock|Price drop)/.test(m.subject));

      it("every alert email carries the link and the one-click headers; after a stop nothing goes to that address, for a guest or an account", async () => {
        const me = await member("01711171801");
        expect((await stockAlert(0)).status).toBe(201);
        await duePrice(1);
        await sweep();
        expect(alertMails()).toHaveLength(2);
        for (const mail of alertMails()) {
          const token = linkToken(mail.text);
          expect(token).toMatch(/^[sp]\.[A-Za-z0-9_]+\.[\w-]{43}$/);
          expect(mail.html).toContain(`#token=${token}`);
          expect(mail.headers).toEqual({
            "List-Unsubscribe": `<https://shop.example.test/api/email-opt-out?token=${token}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            idempotencyKey: expect.any(String), // lib/email/interrupted.ts
          });
        }

        const stopped = await post("/store/email-opt-out", {
          token: linkToken(alertMails()[0]!.text),
          action: "stop",
        });
        expect([stopped.status, stopped.data.topic]).toEqual([200, "alerts"]);
        brevo.sent.length = 0;
        const before = await statuses();

        // New guest alerts: the usual answer, and nothing is kept.
        for (const res of [await stockAlert(2), await priceAlert(2, 2800)]) {
          expect([res.status, res.data]).toEqual([201, { ok: true }]);
        }
        expect(await statuses()).toEqual(before);
        // New alerts of the account with this address are kept, and wait.
        expect((await stockAlert(3, me)).status).toBe(201);
        expect((await priceAlert(4, 2800, me)).status).toBe(201);
        await demand.updatePriceAlerts({
          selector: { variant_id: variants[4]!.id },
          data: { target_amount: 2850 },
        });
        await sweep();
        await retryFailedEmails(getContainer(), inMinutes(10));
        expect(brevo.sent).toEqual([]);
        expect(await statuses()).toEqual([...before, "account active", "account active"].sort());

        // Turned on again in the account: its own alerts go out. The day's third email, though,
        // was the last one, so the other waits.
        const on = await post(
          "/store/customers/me/email-preferences",
          { topic: "alerts", receive: true },
          me,
        );
        expect(on.data.topics.alerts).toBe(true);
        await sweep();
        expect(alertMails()).toHaveLength(1);
        expect((await statuses()).filter((s) => s === "account active")).toHaveLength(1);
      });

      it("stopped in the account after the email was queued: the retry sends nothing and the alerts are done", async () => {
        const me = await member("01711171802");
        brevo.down = true;
        await duePrice(0);
        expect((await stockAlert(1, me)).status).toBe(201);
        await sweep();
        expect(await statuses()).toEqual(["account sending", "guest sending"]);

        const off = await post(
          "/store/customers/me/email-preferences",
          { topic: "alerts", receive: false },
          me,
        );
        expect(off.data.topics).toEqual({ reviews: true, alerts: false });
        brevo.down = false;
        await retryFailedEmails(getContainer(), inMinutes(10));
        // Settled: not one of the job's later steps tries again.
        const settled = await emailRows();
        expect(settled.map((n) => n.status)).toEqual(["success", "success"]);
        for (const min of [30, 720]) await retryFailedEmails(getContainer(), inMinutes(min));
        expect(await emailRows()).toEqual(settled);
        expect(alertMails()).toEqual([]);
        expect(await statuses()).toEqual(["account cancelled", "guest cancelled"]);
      });

      it("no answer from Brevo: the alert goes again later, but not to an address that stopped since", async () => {
        const container = getContainer();
        brevo.down = "timeout";
        await duePrice(0);
        await stockAlert(1);
        await duePrice(2, { email: "other@example.test" });
        await sweep();
        expect(await statuses()).toEqual(["guest sending", "guest sending", "guest sending"]);

        await stopEmails(container, EMAIL, ["alerts"]);
        brevo.down = false;
        await retryFailedEmails(container, inMinutes(40)); // Brevo has forgotten the first try
        for (const min of [60, 720]) await retryFailedEmails(container, inMinutes(min));
        expect(alertMails().map((m) => m.to)).toEqual(["other@example.test"]);
        expect(await statuses()).toEqual(["guest cancelled", "guest cancelled", "guest notified"]);
      });

      it("the account's email changed after the alert was queued: nothing goes to the old address", async () => {
        const me = await member("01711171804");
        brevo.down = true;
        expect((await stockAlert(0, me)).status).toBe(201);
        await duePrice(1, { customer_id: (await demand.listStockAlerts({}))[0]!.customer_id });
        await duePrice(2); // a guest's, for the same address
        await sweep();
        expect(await statuses()).toEqual(["account sending", "account sending", "guest sending"]);

        const next = "moved@example.test";
        await pg().raw(`update customer set email = ? where email = ?`, [next, EMAIL]);
        await confirmEmail(getContainer(), next);
        brevo.down = false;
        await retryFailedEmails(getContainer(), inMinutes(10));
        expect(alertMails().map((m) => [m.to, m.subject.split(":")[0]])).toEqual([
          [EMAIL, expect.stringMatching(/^Price drop/)],
        ]);
        expect(await statuses()).toEqual([...MOVED, "guest notified"]);

        // They wait at the new address, with the place in the queue they had (issue 1852).
        const rows = [...(await demand.listStockAlerts({})), ...(await demand.listPriceAlerts({}))]
          .filter((a) => a.customer_id)
          .map((a) => [a.variant_id, `${a.email} ${a.status}`, +new Date(a.created_at)]);
        for (const n of [0, 1]) {
          const mine = rows.filter(([variant]) => variant === variants[n]!.id);
          expect(mine.map(([, state]) => state).sort()).toEqual([
            `${next} active`,
            `${EMAIL} cancelled`,
          ]);
          expect(mine[0]![2]).toBe(mine[1]![2]);
        }
        expect((await demand.summary()).created_last_7d).toBe(1); // one stock alert, one sign-up
        await sweep();
        await sweep(); // one each, no second one
        const toNew = alertMails().filter((m) => m.to === next);
        expect(toNew.map((m) => m.subject.split(":")[0]).sort()).toEqual([
          expect.stringMatching(/^Back in stock/),
          expect.stringMatching(/^Price drop/),
        ]);
        expect((await statuses()).filter((s) => s === "account notified")).toHaveLength(2);

        // A stop link the old address may have got still works, for that address only.
        const [old] = await demand.listPriceAlerts({ email: EMAIL, status: "cancelled" });
        const stopped = await post("/store/email-opt-out", {
          token: stopToken("p", old!.id, EMAIL),
          action: "stop",
        });
        expect([stopped.status, stopped.data.topic]).toEqual([200, "alerts"]);
        expect([...(await stoppedEmails(getContainer(), [EMAIL, next], "alerts"))]).toEqual([
          EMAIL,
        ]);
      });

      it("moved to an address that is not confirmed yet: the alerts wait for that (issue 1852)", async () => {
        const next = "moved@example.test";
        await movedInOutage("01711171811", next, false);
        await retryFailedEmails(getContainer(), inMinutes(10));
        await sweep();
        expect(alertMails()).toEqual([]);
        expect(await statuses()).toEqual(MOVED);
        await confirmEmail(getContainer(), next);
        await sweep();
        expect(alertMails().map((m) => m.to)).toEqual([next, next]);
      });

      it("moved: what the alert asked for still decides, and so does the new address's stop (issue 1852)", async () => {
        const next = "moved@example.test";
        const { me } = await movedInOutage("01711171812", next);
        // Meanwhile the price is above what they asked for.
        await demand.updatePriceAlerts({ selector: {}, data: { target_amount: 2000 } });
        await stopEmails(getContainer(), next, ["alerts"]);
        await retryFailedEmails(getContainer(), inMinutes(10));
        await sweep();
        expect(alertMails()).toEqual([]);
        expect(await statuses()).toEqual(MOVED);
        const on = await post(
          "/store/customers/me/email-preferences",
          { topic: "alerts", receive: true },
          me,
        );
        expect(on.data.topics.alerts).toBe(true);
        await sweep();
        expect(alertMails().map((m) => m.to)).toEqual([next]);
        expect(alertMails()[0]!.subject).toMatch(/^Back in stock/);
      });

      it("moved, and the old address stopped the emails: the account's alert stays, a guest's ends (issue 1852)", async () => {
        const me = await member("01711171813");
        brevo.down = true;
        expect((await stockAlert(0, me)).status).toBe(201); // the shared email is the account's
        const { variant_id, product_id } = (await demand.listStockAlerts({}))[0]!;
        await demand.createStockAlerts({ variant_id, product_id, email: EMAIL });
        await sweep();
        const next = "moved@example.test";
        await pg().raw(`update customer set email = ? where email = ?`, [next, EMAIL]);
        await confirmEmail(getContainer(), next);
        await stopEmails(getContainer(), EMAIL, ["alerts"]);
        brevo.down = false;
        await retryFailedEmails(getContainer(), inMinutes(10));
        expect(await statuses()).toEqual([
          "account active",
          "account cancelled",
          "guest cancelled",
        ]);
        await sweep();
        expect(alertMails().map((m) => m.to)).toEqual([next]);
      });

      it("moved, but signed up again meanwhile: the newer alert stays the only one; two workers move it once (issue 1852)", async () => {
        const next = "moved@example.test";
        const { me } = await movedInOutage("01711171814", next);
        expect((await stockAlert(0, me)).status).toBe(201);
        const newer = (await demand.listStockAlerts({ status: "active" }))[0]!.id;
        const container = getContainer();
        const [price] = await demand.listPriceAlerts({ status: "sending" });
        await Promise.all([1, 2, 3].map(() => moveAlert(container, "price", price!.id)));
        await retryFailedEmails(container, inMinutes(10));
        expect(await statuses()).toEqual(MOVED);
        expect((await demand.listStockAlerts({ status: "active" })).map((a) => a.id)).toEqual([
          newer,
        ]);
        await sweep();
        expect(alertMails().map((m) => m.to)).toEqual([next, next]);
      });

      it("moved, and the alert they signed up for meanwhile was already sent: no second email, in either language (issue 1852)", async () => {
        const next = "moved@example.test";
        const { me, customer_id } = await movedInOutage("01711171817", next);
        await demand.updatePriceAlerts({ selector: {}, data: { locale: "bn" } });
        expect((await stockAlert(0, me)).status).toBe(201);
        await duePrice(1, { customer_id, email: next, locale: "bn" });
        await sweep();
        const sent = brevo.sent.map((m) => [m.to, m.subject]).sort();
        expect(sent).toEqual([
          [next, "Back in stock: Camera 1"],
          [next, expect.stringMatching(/Camera 2/)],
        ]);

        await retryFailedEmails(getContainer(), inMinutes(10));
        await sweep();
        expect(brevo.sent.map((m) => [m.to, m.subject]).sort()).toEqual(sent);
        expect(await statuses()).toEqual([
          "account cancelled",
          "account cancelled",
          "account notified",
          "account notified",
        ]);
      });

      it("moved, but they cancelled the newer alert: no email; one that ended with the old address does not count (issue 1852)", async () => {
        const next = "moved@example.test";
        const { me, customer_id } = await movedInOutage("01711171818", next);
        expect((await stockAlert(0, me)).status).toBe(201);
        const [newer] = await demand.listStockAlerts({ status: "active" });
        const res = await api.delete(`/store/demand/alerts/${newer!.id}`, { headers: me, ...ok });
        expect(res.status).toBe(200);
        // The newer price alert ended at the address the account left.
        await duePrice(1, { customer_id, email: EMAIL, status: "cancelled" });

        await retryFailedEmails(getContainer(), inMinutes(10));
        await sweep();
        expect(alertMails().map((m) => [m.to, m.subject.split(":")[0]])).toEqual([
          [next, "Price drop"],
        ]);
        expect(await demand.listStockAlerts({ status: "active" })).toEqual([]);
      });

      it("moved after staff re-armed the alert: it is sent although a newer one was already (issue 1852)", async () => {
        const next = "moved@example.test";
        const { customer_id } = await movedInOutage("01711171819", next);
        await demand.updateStockAlerts({ selector: {}, data: { rearm_count: 1 } });
        await demand.createStockAlerts({
          variant_id: variants[0]!.id,
          product_id: variants[0]!.product_id,
          customer_id,
          email: next,
          status: "notified",
        });

        await retryFailedEmails(getContainer(), inMinutes(10));
        await sweep();
        expect(
          alertMails()
            .filter((m) => m.subject.startsWith("Back in stock"))
            .map((m) => m.to),
        ).toEqual([next]);
      });

      it("erased meanwhile: the alert ends and no new one names the person (issue 1852)", async () => {
        const { customer_id } = await movedInOutage("01711171815", "moved@example.test");
        const [stock] = await demand.listStockAlerts({});
        const [price] = await demand.listPriceAlerts({});
        const container = getContainer();
        const { rows: address } = await pg().raw(
          `insert into customer_address (id, customer_id) values ('cuaddr_1852', ?) returning id`,
          [customer_id],
        );
        const db = pg() as unknown as {
          transaction(fn: (trx: Pg) => Promise<void>): Promise<void>;
        };
        /** Waits until `n` statements wait for a row that another transaction holds. */
        const waiting = async (n: number) => {
          for (let i = 0; i < 100; i++) {
            const { rows } = await pg().raw(
              `select 1 from pg_stat_activity
                where datname = current_database() and wait_event_type = 'Lock'`,
            );
            if (rows.length >= n) return;
            await new Promise((r) => setTimeout(r, 50));
          }
          throw new Error(`no ${n} waiting statements`);
        };
        // The erase comes to a stop at the address, after it ended the alerts; the moves start then.
        let erase: Promise<unknown> = Promise.resolve();
        let moves: Promise<unknown> = Promise.resolve();
        await db.transaction(async (trx) => {
          await trx.raw(`select 1 from customer_address where id = ? for update`, [address[0]!.id]);
          erase = erasePersonalData(container, customer_id, {
            actor: { user_id: null, role: null },
          });
          erase.catch(() => undefined); // awaited below
          await waiting(1);
          moves = Promise.all([
            moveAlert(container, "stock", stock!.id),
            moveAlert(container, "price", price!.id),
          ]);
          moves.catch(() => undefined);
          await waiting(3);
        });
        await erase;
        await moves;
        expect(await statuses()).toEqual(["guest cancelled", "guest cancelled"]);
      });

      it("the account's email changed: a guest waiting for the same product at the old address still gets their own email", async () => {
        const me = await member("01711171805");
        brevo.down = true;
        // On two products the account signed up first, so the shared email is its own.
        for (const n of [0, 1]) {
          expect((await stockAlert(n, me)).status).toBe(201);
          await demand.createStockAlerts({
            variant_id: variants[n]!.id,
            product_id: variants[n]!.product_id,
            email: EMAIL,
          });
        }
        await sweep();
        expect(await statuses()).toEqual([
          "account sending",
          "account sending",
          "guest sending",
          "guest sending",
        ]);
        expect(await emailRows()).toHaveLength(2);
        // The guest asks again for the second one meanwhile: that newer alert takes over.
        expect((await stockAlert(1)).status).toBe(201);

        const next = "moved@example.test";
        await pg().raw(`update customer set email = ? where email = ?`, [next, EMAIL]);
        await confirmEmail(getContainer(), next);
        brevo.down = false;
        await retryFailedEmails(getContainer(), inMinutes(10));
        expect(alertMails()).toEqual([]);
        expect(await statuses()).toEqual([
          ...MOVED,
          "guest active",
          "guest active",
          "guest cancelled",
        ]);

        resetRateLimits(); // the two that were not sent count towards the day's three
        await sweep();
        const to = alertMails().map((m) => m.to);
        expect(to.sort()).toEqual([next, next, EMAIL, EMAIL]);
        expect((await statuses()).filter((s) => s === "guest notified")).toHaveLength(2);
      });

      it("a guest signed up first and the account's email changed: the guest gets the email, the account its own at the new address", async () => {
        const me = await member("01711171806");
        brevo.down = true;
        for (const n of [0, 1]) {
          expect((await stockAlert(n)).status).toBe(201);
          expect((await stockAlert(n, me)).status).toBe(201);
        }
        await sweep();
        expect(await statuses()).toEqual([
          "account sending",
          "account sending",
          "guest sending",
          "guest sending",
        ]);

        const next = "moved@example.test";
        await pg().raw(`update customer set email = ? where email = ?`, [next, EMAIL]);
        await confirmEmail(getContainer(), next);
        // Also while Brevo is still down: the old address's email no longer decides over them.
        await retryFailedEmails(getContainer(), inMinutes(10));
        expect(await statuses()).toEqual([
          "account active",
          "account active",
          "guest sending",
          "guest sending",
        ]);
        brevo.down = false;
        await retryFailedEmails(getContainer(), inMinutes(30));
        await sweep();
        expect(
          alertMails()
            .map((m) => m.to)
            .sort(),
        ).toEqual([next, next, EMAIL, EMAIL]);
        expect(new Set((await statuses()).map((s) => s.split(" ")[1]))).toEqual(
          new Set(["notified"]),
        );
        await sweep(); // one each, no second one
        expect(alertMails()).toHaveLength(4);
      });

      it("the old address stops the emails: an account that moved away from it keeps its alert", async () => {
        const me = await member("01711171807");
        brevo.down = true;
        await stockAlert(0);
        await stockAlert(0, me);
        await sweep();
        const next = "moved@example.test";
        await pg().raw(`update customer set email = ? where email = ?`, [next, EMAIL]);
        await confirmEmail(getContainer(), next);
        await stopEmails(getContainer(), EMAIL, ["alerts"]);
        brevo.down = false;
        await retryFailedEmails(getContainer(), inMinutes(10));
        expect(await statuses()).toEqual(["account active", "guest cancelled"]);
        await sweep();
        expect(alertMails().map((m) => m.to)).toEqual([next]);
      });

      it("nothing is sent while the stop list cannot be read: alerts wait, a queued email is tried again", async () => {
        const container = getContainer();
        const warn = jest.spyOn(container.resolve("logger"), "warn");
        brevo.down = true;
        await duePrice(0);
        await sweep(); // queued, failed
        await duePrice(1);
        brevo.down = false;
        await pg().raw(`alter table email_opt_out rename to email_opt_out_gone`);
        try {
          await sweep();
          await retryFailedEmails(container, inMinutes(10));
          expect((await emailRows()).map((n) => [n.status, n.data?._attempts])).toEqual([
            ["failure", 2],
          ]);
          expect(brevo.sent).toEqual([]);
          expect(await statuses()).toEqual(["guest active", "guest sending"]);
        } finally {
          await pg().raw(`alter table email_opt_out_gone rename to email_opt_out`);
        }
        const lines = warn.mock.calls.map(([m]) => String(m)).join("\n");
        expect(lines).toContain("alert(s) wait: Could not read whether");
        expect(lines).not.toMatch(/someone@|[0-9a-f]{64}/);

        await retryFailedEmails(container, inMinutes(20)); // its next step is at 30 minutes
        expect(brevo.sent).toEqual([]);
        await retryFailedEmails(container, inMinutes(30));
        await sweep();
        expect(brevo.sent).toHaveLength(2);
        // The retried one has its stop link and the one-click headers, like the new one.
        for (const mail of alertMails()) {
          const token = linkToken(mail.text);
          expect(token).not.toBe("");
          expect(mail.headers).toMatchObject({
            "List-Unsubscribe": expect.stringContaining(token),
          });
        }
        expect(await statuses()).toEqual(["guest notified", "guest notified"]);
      });

      it("at most three alert emails per address a day, oldest first; the rest wait and are checked again", async () => {
        for (const n of [0, 1, 2, 3, 4]) await duePrice(n);
        await stockAlert(5);
        await duePrice(1, { email: "someone+tag@example.test" }); // the same inbox: waits too
        await duePrice(0, { email: "other@example.test" }); // has its own limit
        await sweep();
        await sweep(); // waiting costs nothing and sends nothing
        const to = (email: string) => brevo.sent.filter((m) => m.to === email).length;
        expect([to(EMAIL), to("other@example.test")]).toEqual([ALERT_EMAILS_PER_DAY, 1]);
        expect(to("someone+tag@example.test")).toBe(0);
        await demand.deletePriceAlerts({ email: "someone+tag@example.test" });
        const active = await demand.listPriceAlerts({ status: "active" });
        expect(active).toHaveLength(3);

        // Overnight one price goes up again (above its target): that alert keeps waiting.
        await demand.updatePriceAlerts({ id: active[0]!.id, target_amount: 2000 });
        const now = jest.spyOn(Date, "now").mockReturnValue(Date.now() + DAY_MS + 1000);
        await sweepPriceAlerts(getContainer());
        now.mockRestore();
        for (let i = 0; i < 100 && to(EMAIL) < 5; i++) await new Promise((r) => setTimeout(r, 100));
        expect(to(EMAIL)).toBe(5);
        expect((await demand.listPriceAlerts({ status: "active" })).map((a) => a.id)).toEqual([
          active[0]!.id,
        ]);
      });

      it("at most ten new guest alerts per address a day, with the same answer; an account's are not counted", async () => {
        const me = await member("01711171803");
        for (let i = 0; i < NEW_GUEST_ALERTS_PER_DAY; i++) {
          expect((await priceAlert(0, 2000 + i)).status).toBe(201);
        }
        const over = await stockAlert(1);
        expect([over.status, over.data]).toEqual([201, { ok: true }]);
        // A "+tag" is the same inbox: counted together, but only counted.
        expect((await stockAlert(1, store, "someone+1@example.test")).status).toBe(201);
        expect((await stockAlert(1, store, "other+1@example.test")).status).toBe(201);
        expect((await stockAlert(2, me)).status).toBe(201);
        expect((await demand.listPriceAlerts({})).length).toBe(NEW_GUEST_ALERTS_PER_DAY);
        expect((await demand.listStockAlerts({})).map((a) => a.email).sort()).toEqual([
          "other+1@example.test",
          EMAIL,
        ]);
      });
    });
  },
});
