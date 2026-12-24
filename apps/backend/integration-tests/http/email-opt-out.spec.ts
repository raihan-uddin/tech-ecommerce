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
import { staffUser } from "../helpers/staff";
import { seedRoles } from "../../src/lib/rbac/seed-roles";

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
      const secrets = ["COOKIE_SECRET", "COOKIE_SECRET_PREVIOUS"].map(
        (name) => [name, process.env[name]] as const,
      );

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
        jest.restoreAllMocks();
        for (const [name, value] of secrets) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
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

      const UNDO = expect.stringMatching(/^emout_[A-Za-z0-9]+\.\d{10}\.[A-Za-z0-9_-]{43}$/);

      it("stops alerts, twice with the same answer; only a hash is stored", async () => {
        const alert = await stockAlert();
        const token = stopToken("s", alert.id, "Guest@Example.test");
        // Neither the address nor its hash is in the link.
        expect(token).not.toMatch(/guest|example/i);
        expect(token).not.toContain(emailHash(EMAIL));

        const answers = [await send(token), await send(token)];
        for (const res of answers) {
          expect([res.status, res.data]).toEqual([200, { ok: true, topic: "alerts", undo: UNDO }]);
        }
        // Nothing but the token itself tells "stopped now" from "stopped before".
        const [first, second] = answers.map((r) => r.data.undo as string);
        expect(first!.length).toBe(second!.length);
        expect(await rows()).toEqual([{ email_hash: emailHash(EMAIL), topic: "alerts" }]);
      });

      it("the link can only stop; undo takes back that very stop, for 15 minutes", async () => {
        const token = stopToken("s", (await stockAlert()).id, EMAIL);
        const first = (await send(token)).data.undo as string;
        const second = (await send(token)).data.undo as string;
        // The link itself starts nothing, in any role.
        expect((await send(token, "start")).status).toBe(400);
        expect((await send(token, "undo")).data).toEqual(INVALID);
        expect((await send(first, "stop")).data).toEqual(INVALID);

        // The second stop made no row: its undo answers the same and changes nothing.
        const noop = await send(second, "undo");
        expect([noop.status, noop.data]).toEqual([200, { ok: true }]);
        expect(await rows()).toHaveLength(1);

        // A changed row id, time or signature.
        const [id, exp, sig] = first.split(".") as [string, string, string];
        for (const bad of [
          `${id}X.${exp}.${sig}`,
          `${id}.${Number(exp) + 1}.${sig}`,
          `${id}.${exp}.${"A".repeat(43)}`,
        ])
          expect((await send(bad, "undo")).data).toEqual(INVALID);

        // Too late.
        const now = Date.now();
        const clock = jest.spyOn(Date, "now").mockReturnValue(now + 15 * 60_000 + 1000);
        const late = await send(first, "undo");
        clock.mockRestore();
        expect(late.data).toEqual(INVALID);
        expect(await rows()).toHaveLength(1);

        const undone = await send(first, "undo");
        expect([undone.status, undone.data]).toEqual([200, { ok: true }]);
        expect(await rows()).toEqual([]);

        // Stopped again with the same link: the old undo does not reach the new stop.
        await send(token);
        expect((await send(first, "undo")).data).toEqual({ ok: true });
        expect(await rows()).toHaveLength(1);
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
        expect([res.status, res.data]).toEqual([200, { ok: true, topic: "reviews", undo: UNDO }]);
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

      it("after a new COOKIE_SECRET old links work only while the previous one is kept, for stopping", async () => {
        const old = process.env.COOKIE_SECRET || "local-dev-only";
        const token = stopToken("s", (await stockAlert()).id, EMAIL);
        const undo = (await send(token)).data.undo as string;

        process.env.COOKIE_SECRET = `rotated-${Math.random()}`;
        delete process.env.COOKIE_SECRET_PREVIOUS;
        expect((await send(token)).data).toEqual(INVALID);
        process.env.COOKIE_SECRET_PREVIOUS = `other-${Math.random()}`;
        expect((await send(token)).data).toEqual(INVALID);
        process.env.COOKIE_SECRET_PREVIOUS = old;
        expect((await send(token)).status).toBe(200);
        expect((await send(undo, "undo")).data).toEqual(INVALID);

        // What was stopped does not depend on a secret.
        expect(await rows()).toEqual([{ email_hash: emailHash(EMAIL), topic: "alerts" }]);
        expect(emailHash(" A@B.C ")).toBe(emailHash("a@b.c"));
      });

      it("only refused tokens count towards the limit: valid stops always get through", async () => {
        const token = stopToken("s", (await stockAlert()).id, EMAIL);
        for (let i = 0; i < 70; i++) expect((await send(token)).status).toBe(200);
        for (let i = 0; i < 60; i++) expect((await send("nonsense")).status).toBe(400);
        const res = await send("nonsense");
        expect(res.status).toBe(429);
        expect(res.headers["retry-after"]).toBe("60");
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
        // Their own stop takes over one made by a link: that link's undo no longer reaches it.
        const link = (await send(stopToken("s", (await stockAlert()).id, EMAIL))).data;
        await api.post(MINE, { topic: "alerts", receive: false }, who.config);
        await send(link.undo as string, "undo");
        expect((await api.get(MINE, who.config)).data.topics.alerts).toBe(false);
        await api.post(MINE, { topic: "alerts", receive: true }, who.config);
        const off = await api.post(MINE, { topic: "reviews", receive: false }, who.config);
        expect(off.data).toEqual({ confirmed: true, topics: { reviews: false, alerts: true } });
        expect(await rows()).toEqual([{ email_hash: emailHash(EMAIL), topic: "reviews" }]);

        for (const body of [{}, { topic: "orders", receive: false }, { topic: "alerts" }])
          expect((await api.post(MINE, body, who.config)).status).toBe(400);
      });

      it("staff record a stop for an address; the activity log does not name it", async () => {
        const container = getContainer();
        await seedRoles(container);
        const as = async (role: string) => ({
          headers: (await staffUser(container, role)).headers,
          ...ok,
        });
        const seller = await as("sales_showroom");
        const record = (body: object, config: object = seller) =>
          api.post("/admin/email-opt-outs", body, config);
        const both = { email: ` ${EMAIL.toUpperCase()} `, topics: ["alerts", "reviews"] };

        // `accounts` sees customers but may not edit them; `warehouse_stock` does neither.
        for (const role of ["accounts", "warehouse_stock"])
          expect((await record(both, await as(role))).status).toBe(403);
        expect((await record(both, ok)).status).toBe(401);
        for (const body of [
          { email: EMAIL },
          { email: EMAIL, topics: [] },
          { email: EMAIL, topics: ["orders"] },
          { email: "not-an-address", topics: ["alerts"] },
          { ...both, note: "x" },
        ])
          expect((await record(body)).status).toBe(400);
        expect(await rows()).toEqual([]);

        // A guest who had pressed the link already: the same answer, and the old undo is over.
        const alert = await stockAlert();
        const undo = (await send(stopToken("s", alert.id, EMAIL))).data.undo as string;
        const later = await stockAlert({ variant_id: "variant_2" });
        const res = await record(both);
        expect([res.status, res.data]).toEqual([200, { ok: true }]);
        await send(undo, "undo");
        expect(await rows()).toEqual([
          { email_hash: emailHash(EMAIL), topic: "alerts" },
          { email_hash: emailHash(EMAIL), topic: "reviews" },
        ]);
        expect((await demand.retrieveStockAlert(later.id)).status).toBe("cancelled");

        const { rows: log } = await pg().raw(
          `select * from audit_entry where entity_type = 'email_opt_out' order by created_at`,
        );
        expect(log.map((e) => [e.action, e.after])).toEqual([
          ["email_opt_out.create", { topic: "alerts" }],
          ["email_opt_out.create", { topic: "reviews" }],
        ]);
        const { rows: ids } = await pg().raw(`select id from email_opt_out`);
        expect(log.map((e) => e.entity_id).sort()).toEqual(ids.map((r) => r.id).sort());
        const { rows: all } = await pg().raw(`select a::text as line from audit_entry a`);
        for (const { line } of all) {
          expect(String(line).toLowerCase()).not.toContain(EMAIL);
          expect(line).not.toContain(emailHash(EMAIL));
        }
      });

      it("a staff member can stop 30 addresses an hour; the 31st try raises one alert", async () => {
        const container = getContainer();
        await seedRoles(container);
        const as = async () => ({
          headers: (await staffUser(container, "sales_showroom")).headers,
          ...ok,
        });
        const [first, second] = [await as(), await as()];
        const record = (n: number | string, config: object) =>
          api.post(
            "/admin/email-opt-outs",
            { email: `person${n}@example.test`, topics: ["alerts"] },
            config,
          );
        const errors = jest.spyOn(container.resolve(ContainerRegistrationKeys.LOGGER), "error");
        try {
          // A mistyped address does not count.
          expect((await record(" x", first)).status).toBe(400);
          for (let n = 0; n < 30; n++) expect((await record(n, first)).status).toBe(200);
          const alerts = () =>
            errors.mock.calls.map(([m]) => String(m)).filter((m) => m.includes("[audit] ALERT"));
          expect(alerts()).toEqual([]);
          for (const n of [30, 31]) expect((await record(n, first)).status).toBe(429);
          expect(await rows()).toHaveLength(30);
          expect(alerts()).toEqual([
            expect.stringMatching(/more than 30 email stops in an hour by staff=user_\w+$/),
          ]);
          // A colleague on the same connection is not held up.
          expect((await record(30, second)).status).toBe(200);
        } finally {
          errors.mockRestore();
        }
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
