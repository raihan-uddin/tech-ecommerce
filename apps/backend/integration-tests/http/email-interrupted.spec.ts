import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { BREVO_API } from "../../src/lib/email/brevo";
import { queueEmail } from "../../src/lib/email/order-emails";
import retryJob, { retryFailedEmails } from "../../src/jobs/retry-failed-emails";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { forgetSystemStatus } from "../../src/lib/system-status";
import { staffUser } from "../helpers/staff";

// A worker that stops while an email is with Brevo: it goes out once, and staff see the numbers.
// Brevo is played here; no email leaves the test.
jest.setTimeout(300 * 1000);

const realFetch = global.fetch;
/** Requests that reached Brevo, by idempotency key. */
let requests: string[] = [];
/** Emails Brevo delivered. */
let delivered: string[] = [];
/** Keys Brevo remembers. */
let known: Set<string>;
let brevo: "up" | "down" | "timeout" | "worker dies before" | "worker dies after";

type Row = { id: string; status: string; data: Record<string, unknown> };
const inMinutes = (min: number) => new Date(Date.now() + min * 60_000);

/** `medusa exec` of helpers/send-and-die.ts on the test database, until it is killed. */
function killedWorker(databaseUrl: string, orderId: string) {
  return new Promise<string>((done) => {
    const cwd = resolve(__dirname, "../..");
    const child = spawn(
      resolve(cwd, "node_modules/.bin/medusa"),
      ["exec", "./integration-tests/helpers/send-and-die.ts", orderId],
      {
        cwd,
        env: { ...process.env, DATABASE_URL: databaseUrl, MEDUSA_WORKER_MODE: "server" },
      },
    );
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    child.on("close", () => done(output));
  });
}

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer, dbConfig }) => {
    describe("emails cut off while sending", () => {
      let container: MedusaContainer;
      let orderId: string;

      const row = async (key: string) => {
        const [found] = await container
          .resolve(Modules.NOTIFICATION)
          .listNotifications({ idempotency_key: key } as never);
        return found as unknown as Row;
      };
      const queue = (key: string) =>
        queueEmail(container, {
          to: `${key}@example.test`,
          template: "staff-new-order",
          ref: { order_id: orderId, locale: "en" },
          idempotency_key: key,
          trigger: "order.placed",
        });
      /** Runs `send` until its request reaches Brevo; the worker never comes back from it. */
      const dieDuring = async (send: () => Promise<unknown>) => {
        const before = requests.length;
        void send();
        while (requests.length === before) await new Promise((r) => setTimeout(r, 50));
      };
      const setTemplate = (key: string, template: string) =>
        container
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw("update notification set template = ? where idempotency_key = ?", [template, key]);

      beforeEach(async () => {
        container = getContainer();
        requests = [];
        delivered = [];
        known = new Set();
        brevo = "up";
        jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
          if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
          if (String(url).endsWith("/account")) return Response.json({}); // the system status asks
          const body = JSON.parse(String(init!.body));
          const key = body.headers.idempotencyKey as string;
          const seen = known.has(key);
          const accept = () => {
            known.add(key);
            if (!seen) delivered.push(body.to[0].email);
          };
          requests.push(key);
          if (brevo === "down") return new Response("{}", { status: 503 });
          if (brevo === "timeout") throw new DOMException("too slow", "TimeoutError");
          if (brevo === "worker dies before") return new Promise<Response>(() => {});
          accept();
          if (brevo === "worker dies after") return new Promise<Response>(() => {});
          return seen
            ? new Response(JSON.stringify({ code: "duplicate_parameter" }), { status: 400 })
            : new Response(JSON.stringify({ messageId: "<m@test>" }), { status: 201 });
        });
        // Placed before the email connector exists: the order's own email is not in the way.
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        orderId = order.id;
        const placed = `order-placed:${orderId}`;
        while ((await row(placed))?.status !== "failure") {
          await new Promise((r) => setTimeout(r, 50));
        }
        await container
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw("delete from notification");
        const { settings, secrets } = prepareValues("email", CONNECTORS.email!, {
          provider: "brevo",
          mode: "sandbox",
          api_key: "test-api-key-0000000000000000-ABCD",
          from_email: "orders@example.test",
          from_name: "Test Shop",
        });
        await updateConnectorWorkflow(container).run({
          input: { slug: "email", actor: { user_id: null, role: null }, settings, secrets },
        });
      });
      afterEach(() => jest.restoreAllMocks());

      it("a killed worker process: the email waits, then the same try is repeated with the same key", async () => {
        const output = await killedWorker(dbConfig.clientUrl, orderId);
        const key = /BREVO (\S+)/.exec(output)?.[1];
        if (!key) throw new Error(`The worker did not reach Brevo:\n${output.slice(-2000)}`);
        expect(await row("killed")).toMatchObject({ status: "pending" });

        const created = Date.parse(
          ((await row("killed")) as unknown as { created_at: string }).created_at,
        );
        const after = (min: number) => new Date(created + min * 60_000);
        await retryFailedEmails(container, after(3)); // it could still be sending
        expect(requests).toEqual([]);
        await retryFailedEmails(container, after(5));
        expect(requests).toEqual([key]);
        expect(delivered).toEqual(["killed@example.test"]);
        const done = await row("killed");
        expect(done.status).toBe("success");
        expect(done.data).toEqual({ order_id: orderId, locale: "en", _sending: null });

        await retryFailedEmails(container, after(60));
        expect(requests).toHaveLength(1);
      });

      it("Brevo had taken it: the customer gets one email", async () => {
        brevo = "worker dies after";
        await dieDuring(() => queue("taken"));
        brevo = "up";
        await retryFailedEmails(container, inMinutes(10));
        expect(requests).toHaveLength(2);
        expect(delivered).toEqual(["taken@example.test"]);
        expect((await row("taken")).status).toBe("success");
      });

      it("killed during a retry: that retry is repeated, with its own key", async () => {
        brevo = "down";
        await queue("retry");
        brevo = "worker dies after";
        await dieDuring(() => retryFailedEmails(container, inMinutes(10)));
        expect(await row("retry")).toMatchObject({
          status: "failure",
          data: { _attempts: 2, _sending: expect.any(String) },
        });
        brevo = "up";
        await retryFailedEmails(container, inMinutes(20));
        expect(requests[1]).not.toBe(requests[0]); // Brevo refused the first try: a new key
        expect(requests[2]).toBe(requests[1]);
        expect(delivered).toEqual(["retry@example.test"]);
        const done = await row("retry");
        expect(done).toMatchObject({ status: "success", data: { _attempts: 2, _sending: null } });
      });

      it("no answer from Brevo: the same key while Brevo knows it, then the next try", async () => {
        brevo = "timeout";
        await queue("slow");
        expect(await row("slow")).toMatchObject({
          status: "failure",
          data: { _sending: expect.any(String) },
        });
        await retryFailedEmails(container, inMinutes(10));
        expect(requests[1]).toBe(requests[0]);
        brevo = "up";
        await retryFailedEmails(container, inMinutes(30));
        expect(requests[2]).not.toBe(requests[0]);
        expect(await row("slow")).toMatchObject({ status: "success", data: { _attempts: 2 } });
      });

      it("the shop was down for longer: an order email goes again, a review request does not", async () => {
        brevo = "worker dies before";
        await dieDuring(() => queue("order"));
        await dieDuring(() => queue("review"));
        await setTemplate("review", "review-request");
        brevo = "up";
        await retryFailedEmails(container, inMinutes(40));
        expect(delivered).toEqual(["order@example.test"]);
        expect(await row("review")).toMatchObject({ status: "failure", data: { _attempts: 6 } });
      });

      it("two workers: the second run leaves the emails to the first", async () => {
        brevo = "down";
        await queue("once");
        await container
          .resolve(ContainerRegistrationKeys.PG_CONNECTION)
          .raw("update notification set created_at = now() - interval '11 minutes'");
        requests = [];
        brevo = "up";
        await Promise.all([retryJob(container), retryJob(container)]);
        expect(requests).toHaveLength(1);
        expect(delivered).toEqual(["once@example.test"]);
      });

      it("system status counts what waits and what failed for good; settings.view only", async () => {
        const opts = (headers: object) => ({ headers, validateStatus: () => true });
        await seedRoles(container);
        const manager = await staffUser(container, "manager");
        const sales = await staffUser(container, "sales_showroom");
        const status = () => {
          forgetSystemStatus(); // the answer is kept for half a minute
          return api.get("/admin/system-status", opts(manager.headers));
        };
        expect((await api.get("/admin/system-status", opts({}))).status).toBe(401);
        expect((await api.get("/admin/system-status", opts(sales.headers))).status).toBe(403);
        expect((await status()).data.emails).toEqual({ waiting: 0, failed: 0, failed_days: 7 });

        await queue("sent");
        brevo = "down";
        for (const key of ["waits", "no tries left", "yesterday", "history"]) await queue(key);
        brevo = "worker dies before";
        await dieDuring(() => queue("cut off"));
        const set = (key: string, sql: string) =>
          container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw(`update notification set ${sql} where idempotency_key = ?`, [key]);
        await set("no tries left", `data = data || '{"_attempts": 6}'`);
        await set("yesterday", "created_at = now() - interval '25 hours'");
        await set("history", "created_at = now() - interval '8 days'");
        const res = await status();
        expect(res.status).toBe(200);
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.data.emails).toEqual({ waiting: 2, failed: 2, failed_days: 7 });

        // One the retry job does not know is not "sent again by itself"; an erased customer's
        // emails count nowhere.
        await setTemplate("waits", "some-new-email");
        await set("yesterday", `"to" = 'erased'`);
        await set("cut off", `"to" = 'erased'`);
        expect((await status()).data.emails).toMatchObject({ waiting: 0, failed: 2 });
        await set("waits", "template = null");
        expect((await status()).data.emails).toMatchObject({ waiting: 0, failed: 2 });
      });
    });
  },
});
