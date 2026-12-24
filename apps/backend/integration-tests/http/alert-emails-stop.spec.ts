import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";

import {
  retryFailedEmails,
  sweepPriceAlerts,
  sweepStockAlerts,
} from "../../src/jobs/retry-failed-emails";
import { ALERT_EMAILS_PER_DAY, NEW_GUEST_ALERTS_PER_DAY } from "../../src/lib/alert-emails";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedStore } from "../../src/lib/seed-store";
import { DEMAND_MODULE } from "../../src/modules/demand";
import type DemandModuleService from "../../src/modules/demand/service";
import { loadAllClients } from "../helpers/clients";
import { configureEmail, mockBrevo } from "../helpers/email";
import { confirmEmail } from "../helpers/email-confirmation";

jest.setTimeout(240 * 1000);

// Alert emails follow the stop list and the daily limits (issue 1718), for guests and accounts.

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const EMAIL = "someone@example.test";
const DAY_MS = 86_400_000;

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

      /** The scheduled sweeps, then waits until every email they queued was tried. */
      async function sweep() {
        const container = getContainer();
        await sweepStockAlerts(container);
        await sweepPriceAlerts(container);
        for (let last = "", same = 0, i = 0; i < 100 && same < 5; i++) {
          await new Promise((r) => setTimeout(r, 100));
          const now = `${brevo.sent.length} ${(await statuses()).join()}`;
          same = now === last ? same + 1 : 0;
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
        await retryFailedEmails(getContainer());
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
        await retryFailedEmails(getContainer());
        await retryFailedEmails(getContainer());
        expect(alertMails()).toEqual([]);
        expect(await statuses()).toEqual(["account cancelled", "guest cancelled"]);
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
          await retryFailedEmails(container);
          expect(brevo.sent).toEqual([]);
          expect(await statuses()).toEqual(["guest active", "guest sending"]);
        } finally {
          await pg().raw(`alter table email_opt_out_gone rename to email_opt_out`);
        }
        const lines = warn.mock.calls.map(([m]) => String(m)).join("\n");
        expect(lines).toContain("alert(s) wait: Could not read whether");
        expect(lines).not.toMatch(/someone@|[0-9a-f]{64}/);

        await retryFailedEmails(container);
        await sweep();
        expect(brevo.sent).toHaveLength(2);
        expect(await statuses()).toEqual(["guest notified", "guest notified"]);
      });

      it("at most three alert emails per address a day, oldest first; the rest wait and are checked again", async () => {
        for (const n of [0, 1, 2, 3, 4]) await duePrice(n);
        await stockAlert(5);
        await duePrice(0, { email: "other@example.test" }); // has its own limit
        await sweep();
        await sweep(); // waiting costs nothing and sends nothing
        const to = (email: string) => brevo.sent.filter((m) => m.to === email).length;
        expect([to(EMAIL), to("other@example.test")]).toEqual([ALERT_EMAILS_PER_DAY, 1]);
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
        expect((await stockAlert(1, store, "other@example.test")).status).toBe(201);
        expect((await stockAlert(2, me)).status).toBe(201);
        expect((await demand.listPriceAlerts({})).length).toBe(NEW_GUEST_ALERTS_PER_DAY);
        expect((await demand.listStockAlerts({})).map((a) => a.email).sort()).toEqual([
          "other@example.test",
          EMAIL,
        ]);
      });
    });
  },
});
