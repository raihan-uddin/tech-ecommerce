import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { emailHash, stopToken } from "../../src/lib/email-opt-out";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { Migration20261224190000 } from "../../src/modules/email-change/migrations/Migration20261224190000";
import { placeOrder } from "../helpers/checkout";
import { confirmEmail } from "../helpers/email-confirmation";

jest.setTimeout(240 * 1000);

// Stopping review and alert emails (issues 1738, 1718): the signed link and the account page.

const ok = { validateStatus: () => true };
const ROUTE = "/store/email-opt-out";
const MINE = "/store/customers/me/email-preferences";
const EMAIL = "guest@example.test";
const PASSWORD = ["t", "optout", "Z9"].join("-");
const INVALID = {
  type: "not_allowed",
  code: "invalid_token",
  message: "This link is not valid.",
};

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("email opt-out (issues 1738, 1718)", () => {
      let store: Record<string, string>;
      let demand: DemandModuleService;
      const cookieSecret = process.env.COOKIE_SECRET;

      beforeEach(async () => {
        resetRateLimits();
        const key = await getContainer()
          .resolve(Modules.API_KEY)
          .createApiKeys({ title: "Store", type: "publishable", created_by: "test" });
        const channel = await getContainer()
          .resolve(Modules.SALES_CHANNEL)
          .createSalesChannels({ name: "Web" });
        await getContainer()
          .resolve(ContainerRegistrationKeys.LINK)
          .create({
            [Modules.API_KEY]: { publishable_key_id: key.id },
            [Modules.SALES_CHANNEL]: { sales_channel_id: channel.id },
          });
        store = { "x-publishable-api-key": key.token };
        demand = getContainer().resolve(DEMAND_MODULE);
      });
      afterEach(() => {
        if (cookieSecret === undefined) delete process.env.COOKIE_SECRET;
        else process.env.COOKIE_SECRET = cookieSecret;
      });

      const pg = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as Pg;
      const rows = async () =>
        (await pg().raw(`select email_hash, topic from email_opt_out order by topic`)).rows;
      const send = (token: string, action = "stop", headers: object = store) =>
        api.post(ROUTE, { token, action }, { headers, ...ok });
      const stockAlert = (over: object = {}) =>
        demand.createStockAlerts({
          variant_id: "variant_1",
          product_id: "prod_1",
          email: EMAIL,
          ...over,
        });
      const priceAlert = (over: object = {}) =>
        demand.createPriceAlerts({
          variant_id: "variant_1",
          product_id: "prod_1",
          email: EMAIL,
          target_amount: 900,
          ...over,
        });

      async function account(phone: string, email: string) {
        const reg = await api.post(
          "/auth/customer/phonepass/register",
          { phone, password: PASSWORD, email },
          ok,
        );
        const created = await api.post(
          "/store/customers",
          { first_name: "Rahim", last_name: "Uddin", email },
          { headers: { ...store, authorization: `Bearer ${reg.data.token}` }, ...ok },
        );
        expect(created.status).toBe(200);
        const login = await api.post(
          "/auth/customer/phonepass",
          { identifier: phone, password: PASSWORD },
          ok,
        );
        return {
          id: created.data.customer.id as string,
          config: {
            headers: { ...store, authorization: `Bearer ${login.data.token as string}` },
            ...ok,
          },
        };
      }

      it("stops alerts, twice without harm, and starts them again; only a hash is stored", async () => {
        const alert = await stockAlert();
        const token = stopToken("s", alert.id, "Guest@Example.test");
        // Neither the address nor its hash is in the link.
        expect(token).not.toMatch(/guest|example/i);
        expect(token).not.toContain(emailHash(EMAIL));

        for (let i = 0; i < 2; i++) {
          const res = await send(token);
          expect([res.status, res.data]).toEqual([200, { ok: true, topic: "alerts" }]);
        }
        expect(await rows()).toEqual([{ email_hash: emailHash(EMAIL), topic: "alerts" }]);

        for (let i = 0; i < 2; i++) {
          const res = await send(token, "start");
          expect([res.status, res.data]).toEqual([200, { ok: true, topic: "alerts" }]);
        }
        expect(await rows()).toEqual([]);
      });

      it("stopping alerts cancels the waiting guest alerts of that address only", async () => {
        const mine = await stockAlert();
        await stockAlert({ variant_id: "variant_2", customer_id: "cus_1" });
        await stockAlert({ email: "other@example.test" });
        await stockAlert({ variant_id: "variant_3", status: "notified" });
        await priceAlert();
        const otherPrice = await priceAlert({ email: "other@example.test" });

        expect((await send(stopToken("s", mine.id, EMAIL))).status).toBe(200);
        const stock = (await demand.listStockAlerts({})).map(
          (a) => `${a.email} ${a.variant_id} ${a.status}`,
        );
        expect(stock.sort()).toEqual([
          `${EMAIL} variant_1 cancelled`,
          `${EMAIL} variant_2 active`,
          `${EMAIL} variant_3 notified`,
          "other@example.test variant_1 active",
        ]);
        const price = await demand.listPriceAlerts({ status: "active" });
        expect(price.map((a) => a.id)).toEqual([otherPrice.id]);
      });

      it("an order's link stops review requests and leaves the alerts alone", async () => {
        const { orderId, email } = await orderWithEmail();
        const alert = await priceAlert({ email });
        const res = await send(stopToken("o", orderId, email));
        expect([res.status, res.data]).toEqual([200, { ok: true, topic: "reviews" }]);
        expect(await rows()).toEqual([{ email_hash: emailHash(email), topic: "reviews" }]);
        expect((await demand.retrievePriceAlert(alert.id)).status).toBe("active");
      });

      async function orderWithEmail() {
        const placed = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const { rows: found } = await pg().raw(`select id, email from "order" limit 1`);
        expect(placed).toBeTruthy();
        return { orderId: found[0]!.id as string, email: found[0]!.email as string };
      }

      it("refuses every token that is not ours with the same answer, and changes nothing", async () => {
        const a = await stockAlert();
        const b = await stockAlert({ email: "other@example.test" });
        const price = await priceAlert();
        const good = stopToken("s", a.id, EMAIL);
        const mac = good.split(".")[2]!;
        const bad = [
          "",
          "nonsense",
          `${good}x`,
          `s.${a.id}.${"A".repeat(43)}`,
          `s.${b.id}.${mac}`, // another alert
          `p.${price.id}.${mac}`, // another kind
          `o.${a.id}.${mac}`,
          stopToken("s", "salert_none", EMAIL),
          stopToken("s", a.id, "other@example.test"), // signed for another address
        ];
        for (const token of bad) {
          const res = await send(token);
          expect([token, res.status, res.data]).toEqual([token, 400, INVALID]);
        }
        expect(await rows()).toEqual([]);
        expect((await demand.retrieveStockAlert(a.id)).status).toBe("active");

        // The address in the row changed (an erase, too): the old link is over.
        await demand.updateStockAlerts({ id: a.id, email: "erased@erased.invalid" });
        expect((await send(good)).data).toEqual(INVALID);
      });

      it("after a new COOKIE_SECRET an old link is refused, and what was stopped stays stopped", async () => {
        const alert = await stockAlert();
        const token = stopToken("s", alert.id, EMAIL);
        await send(token);
        process.env.COOKIE_SECRET = `rotated-${Math.random()}`;
        const res = await send(token, "start");
        expect([res.status, res.data]).toEqual([400, INVALID]);
        expect(await rows()).toHaveLength(1);
        // Not keyed: known SHA-256 of the lower-case address.
        expect(emailHash(" A@B.C ")).toBe(emailHash("a@b.c"));
      });

      it("opening the link changes nothing: there is no GET; a wrong body is 400", async () => {
        const token = stopToken("s", (await stockAlert()).id, EMAIL);
        const get = await api.get(`${ROUTE}?token=${token}`, { headers: store, ...ok });
        expect(get.status).toBe(404);
        for (const body of [{}, { token }, { token, action: "x" }, { token, action: "stop", e: 1 }])
          expect((await api.post(ROUTE, body, { headers: store, ...ok })).status).toBe(400);
        expect(await rows()).toEqual([]);
      });

      it("account: refused signed out; hidden and refused until the email is confirmed", async () => {
        const guest = { headers: store, ...ok };
        expect((await api.get(MINE, guest)).status).toBe(401);
        expect((await api.post(MINE, { topic: "alerts", receive: false }, guest)).status).toBe(401);

        // Someone registers with an address whose owner stopped the alerts.
        await send(stopToken("s", (await stockAlert()).id, EMAIL));
        const who = await account("01712345901", EMAIL);
        expect((await api.get(MINE, who.config)).data).toEqual({ confirmed: false });
        const refused = await api.post(MINE, { topic: "alerts", receive: true }, who.config);
        expect(refused.status).toBe(409);
        expect(refused.data.code).toBe("email_not_confirmed");
        expect(await rows()).toHaveLength(1);

        // The owner of the mailbox sees it and may turn it on again.
        await confirmEmail(getContainer(), { id: who.id });
        const mine = await api.get(MINE, who.config);
        expect(mine.data).toEqual({ confirmed: true, topics: { reviews: true, alerts: false } });
        expect(mine.headers["cache-control"]).toContain("no-store");
        const on = await api.post(MINE, { topic: "alerts", receive: true }, who.config);
        expect(on.data).toEqual({ confirmed: true, topics: { reviews: true, alerts: true } });
        const off = await api.post(MINE, { topic: "reviews", receive: false }, who.config);
        expect(off.data).toEqual({ confirmed: true, topics: { reviews: false, alerts: true } });
        expect(await rows()).toEqual([{ email_hash: emailHash(EMAIL), topic: "reviews" }]);

        for (const body of [{}, { topic: "orders", receive: false }, { topic: "alerts" }])
          expect((await api.post(MINE, body, who.config)).status).toBe(400);
      });

      it("the migration goes down and up again", async () => {
        const run = async (way: "up" | "down") => {
          const queries: string[] = [];
          const self = { addSql: (sql: string) => queries.push(sql) };
          await Migration20261224190000.prototype[way].call(
            self as unknown as Migration20261224190000,
          );
          for (const sql of queries) await pg().raw(sql);
        };
        const table = async () =>
          (await pg().raw(`select to_regclass('public.email_opt_out')::text as t`)).rows[0]!.t;
        await run("down");
        expect(await table()).toBeNull();
        await run("up");
        await run("up");
        expect(await table()).toBe("email_opt_out");
      });
    });
  },
});
