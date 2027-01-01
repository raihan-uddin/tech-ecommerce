import { medusaIntegrationTestRunner, TestEventUtils } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { asValue } from "@medusajs/framework/awilix";
import { Modules } from "@medusajs/framework/utils";
import { BREVO_API } from "../../src/lib/email/brevo";
import { cancelOrderWorkflow } from "@medusajs/medusa/core-flows";
import pickupReadyEmail from "../../src/subscribers/pickup-ready-email";
import { emailDataFor } from "../../src/lib/email/order-emails";
import { retryFailedEmails } from "../../src/jobs/retry-failed-emails";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { loadAllClients } from "../helpers/clients";
import { placeOrder as placeOrderOnly } from "../helpers/checkout";

jest.setTimeout(180 * 1000);

// Brevo is mocked: no email leaves the test. Other fetch calls pass through.
const realFetch = global.fetch;
let sent: { to: string; subject: string; text: string; sandbox: boolean }[] = [];
let brevoDown = false;
let alertEmails: string[] = [];

async function configureEmail(container: MedusaContainer) {
  // Same path as the admin route: validate + encrypt, then the workflow.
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
}

type Row = {
  to: string;
  template: string;
  status: string;
  idempotency_key: string;
  data: Record<string, unknown>;
};

async function waitForNotifications(container: MedusaContainer, n: number, timeoutMs = 8000) {
  const service = container.resolve(Modules.NOTIFICATION);
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    const rows = (await service.listNotifications({})) as unknown as Row[];
    if (rows.length >= n && rows.every((r) => r.status !== "pending")) return rows;
    await new Promise((r) => setTimeout(r, 100));
  }
  return (await service.listNotifications({})) as unknown as Row[];
}

/** The retry job as it runs `min` minutes from now. */
const inMinutes = (min: number) => new Date(Date.now() + min * 60_000);

/**
 * Resolves when the `order.placed` subscribers have finished. They send the customer's email, then
 * the shop's: a test that goes on after the first one leaves the second to the next test.
 */
const orderEmailsSent = (container: MedusaContainer) =>
  TestEventUtils.waitSubscribersExecution(
    "order.placed",
    container.resolve(Modules.EVENT_BUS) as never,
  );

/** Places an order and waits for all of its emails. */
const placeOrder: typeof placeOrderOnly = async (api, container, input) => {
  const emails = orderEmailsSent(container);
  const placed = await placeOrderOnly(api, container, input);
  await emails;
  return placed;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("order emails (#487)", () => {
      let realSettings: unknown;

      beforeEach(() => {
        sent = [];
        brevoDown = false;
        alertEmails = [];
        realSettings ??= getContainer().resolve("shop_settings");
        // Stand-in for the shop_settings module (contract: getSetting(key) → value | null).
        getContainer().register(
          "shop_settings",
          asValue({
            getSetting: async (key: string) =>
              key === "order_alerts"
                ? { emails: alertEmails }
                : key === "business"
                  ? {
                      hotline: "01900000000",
                      address: { en: { shop: "Shop 1", street: "Test Road", city: "Dhaka" } },
                      opening_hours: [{ day: "sat", open: "10:00", close: "20:00", closed: false }],
                    }
                  : null,
          }),
        );
        jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
          if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
          if (brevoDown) return new Response("{}", { status: 503 });
          const body = JSON.parse(String(init!.body));
          const headers = init!.headers as Record<string, string>;
          sent.push({
            to: body.to[0].email,
            subject: body.subject,
            text: body.textContent,
            sandbox: headers["X-Sib-Sandbox"] === "drop",
          });
          return new Response(JSON.stringify({ messageId: `<m${sent.length}@test>` }), {
            status: 201,
          });
        });
      });
      afterEach(() => jest.restoreAllMocks());

      it("COD order: Bangla confirmation once, plus the staff alert from order_alerts", async () => {
        const container = getContainer();
        await configureEmail(container);
        alertEmails = ["staff@example.test"];
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          locale: "bn",
        });
        const rows = await waitForNotifications(container, 2);
        expect(rows.map((r) => [r.template, r.status]).sort()).toEqual([
          ["order-placed", "success"],
          ["staff-new-order", "success"],
        ]);

        const customer = sent.find((s) => s.to === "shopper@example.test")!;
        expect(customer.subject).toBe(`অর্ডার #${order.display_id} গ্রহণ করা হয়েছে`);
        expect(customer.text).toContain("আমরা আপনাকে কল করব");
        // 5000 + the delivery fee inside Dhaka from the seeded client (placeOrder uses the first).
        const [seeded] = loadAllClients() as unknown as {
          seed: { delivery: { insideDhaka: number } };
        }[];
        const total = 5000 + seeded!.seed.delivery.insideDhaka;
        expect(customer.text).toContain(`৳${total.toLocaleString("en-US")}`);
        expect(customer.sandbox).toBe(true);
        expect(sent.find((s) => s.to === "staff@example.test")!.subject).toContain("COD");

        // No PII in the notification table: ids only; the email was rebuilt at send time.
        for (const r of rows) expect(Object.keys(r.data).sort()).toEqual(["locale", "order_id"]);
        expect(rows[0]!.data).toEqual({ order_id: order.id, locale: "bn" });
        const stored = JSON.stringify(rows.map((r) => r.data));
        for (const pii of ["01700000000", "Road 1", "Test Shopper", "Test camera"]) {
          expect(stored).not.toContain(pii);
        }
        expect(sent.find((s) => s.to === "staff@example.test")!.text).toContain("01700000000");

        // The same event again sends nothing new (idempotent).
        const again = orderEmailsSent(container);
        await container
          .resolve(Modules.EVENT_BUS)
          .emit({ name: "order.placed", data: { id: order.id } });
        await again;
        expect(sent).toHaveLength(2);
      });

      it.each([
        [
          {
            first_name: "M/S S.M.Karim",
            address_1: "12/A R.K.Mission Road",
            address_2: "P.O.Savar",
          },
          "12/A R.K. Mission Road, P.O. Savar, ",
          "M/S S.M. Karim",
        ],
        [
          {
            first_name: "Pay https://other.test/pay",
            address_1: "www.other.test",
            phone: "01700000000 other.test",
          },
          "www. other. test, ",
          "01700000000",
        ],
      ])("the delivery address is in every email, and no web address: %j", async (...row) => {
        const [address, line, inStaffEmail] = row;
        const container = getContainer();
        await configureEmail(container);
        alertEmails = ["staff@example.test"];
        await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          address,
        });
        await waitForNotifications(container, 2);
        expect(sent).toHaveLength(2);
        for (const { text } of sent) {
          expect(text).toContain(line);
          expect(text).toContain("Dhaka");
          expect(text).not.toContain("other.test");
        }
        expect(sent.find((s) => s.to === "staff@example.test")!.text).toContain(inStaffEmail);
      });

      it("order without an email: the staff alert to every address, once; nothing to the customer", async () => {
        const container = getContainer();
        await configureEmail(container);
        const noEmail = () =>
          placeOrder(api, container, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            email: null,
          });

        // No alert address: no email at all.
        await noEmail();
        expect(await waitForNotifications(container, 0)).toEqual([]);

        alertEmails = ["one@example.test"];
        const { order } = await noEmail();
        await waitForNotifications(container, 1);
        expect(sent.map((s) => s.to)).toEqual(["one@example.test"]);
        expect(sent[0]!.subject).toContain(`New order #${order.display_id}`);
        expect(sent[0]!.text).toMatch(/^Customer: Test Shopper · 01700000000$/m);

        sent = [];
        alertEmails = ["one@example.test", "two@example.test"];
        const { order: second } = await noEmail();
        const rows = await waitForNotifications(container, 3);
        expect(rows.map((r) => [r.template, r.status])).toEqual(
          Array(3).fill(["staff-new-order", "success"]),
        );
        expect(sent.map((s) => s.to).sort()).toEqual(alertEmails);

        // The same event again sends nothing twice.
        const again = orderEmailsSent(container);
        await container
          .resolve(Modules.EVENT_BUS)
          .emit({ name: "order.placed", data: { id: second.id } });
        await again;
        expect(sent).toHaveLength(2);

        // The other staff emails can be built; a customer email never is.
        for (const template of ["staff-customer-cancel", "staff-return-request"]) {
          const data = await emailDataFor(container, { order_id: second.id }, template);
          expect(data.order).toMatchObject({ email: null, phone: "01700000000" });
        }
        await expect(
          emailDataFor(container, { order_id: second.id }, "order-shipped"),
        ).rejects.toThrow("has no email address");
        await cancelOrderWorkflow(container).run({ input: { order_id: second.id } });
        await new Promise((r) => setTimeout(r, 1000));
        expect(sent).toHaveLength(2);
      });

      it("real seeded settings: hotline, and the English address when the বাংলা one is empty", async () => {
        const container = getContainer();
        container.register("shop_settings", asValue(realSettings));
        // Same client as placeOrder (the first in clients/); the seed leaves address.bn empty (#684).
        const [client] = loadAllClients() as unknown as {
          seed: { contact: { phone: string; address: { street: string; locality: string } } };
        }[];
        await seedSettings(container, client);
        await configureEmail(container);
        await placeOrder(api, container, {
          option: STORE_PICKUP,
          provider: SHOWROOM_PROVIDER,
          locale: "bn",
        });
        await waitForNotifications(container, 1);
        const { phone, address } = client!.seed.contact;
        expect(sent[0]!.text).toContain(`হটলাইন: ${phone}`);
        expect(sent[0]!.text).toContain(`শোরুমের ঠিকানা: ${address.street}, ${address.locality}`);
      });

      it("pickup order says we'll tell you when it's ready", async () => {
        const container = getContainer();
        await configureEmail(container);
        await placeOrder(api, container, { option: STORE_PICKUP, provider: SHOWROOM_PROVIDER });
        await waitForNotifications(container, 1);
        expect(sent).toHaveLength(1);
        expect(sent[0]!.text).toContain("We'll tell you when your order is ready");
        // Showroom details from shop_settings `business`, read at send time.
        expect(sent[0]!.text).toContain("Hotline: 01900000000");
        expect(sent[0]!.text).toContain("Showroom address: Shop 1, Test Road, Dhaka");
        expect(sent[0]!.text).toContain("Opening hours: Sat 10:00–20:00");
      });

      it("never blocks checkout: no connector or Brevo down → order placed, email retried later", async () => {
        const container = getContainer();
        brevoDown = true;
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        expect(order.id).toBeTruthy();
        let [row] = await waitForNotifications(container, 1);
        expect(row!.status).toBe("failure"); // not configured yet

        await configureEmail(container);
        await retryFailedEmails(container, inMinutes(5)); // too early: not tried
        expect((await waitForNotifications(container, 1))[0]!.data).not.toHaveProperty("_attempts");
        await retryFailedEmails(container, inMinutes(10));
        [row] = await waitForNotifications(container, 1);
        expect(row!.status).toBe("failure"); // configured, but Brevo is down

        brevoDown = false;
        await retryFailedEmails(container, inMinutes(20)); // the next step is 30 minutes
        expect(sent).toHaveLength(0);
        await retryFailedEmails(container, inMinutes(30));
        [row] = await waitForNotifications(container, 1);
        expect(row!.status).toBe("success");
        expect(sent).toHaveLength(1);

        await retryFailedEmails(container, inMinutes(60)); // nothing left to retry
        expect(sent).toHaveLength(1);
      });

      it("order placed, sent after the pickup is ready: the receipt without old next steps", async () => {
        const container = getContainer();
        await configureEmail(container);
        brevoDown = true;
        const { order } = await placeOrder(api, container, {
          option: STORE_PICKUP,
          provider: SHOWROOM_PROVIDER,
        });
        await container
          .resolve(Modules.ORDER)
          .updateOrders([{ id: order.id, metadata: { pickup_ready: true } }]);

        brevoDown = false;
        await retryFailedEmails(container, inMinutes(10));
        const receipt = sent.find((s) => s.subject === `Order #${order.display_id} received`)!;
        expect(receipt.text).toContain("Thank you, your order is placed");
        expect(receipt.text).not.toMatch(/We'll tell you when|Pay at the showroom/);

        // "Ready" queued while Brevo is down; staff take the mark off, a retry comes, and they
        // set it again: the customer gets the email, once.
        const orders = container.resolve(Modules.ORDER);
        const ready = async (on: boolean) => {
          const metadata = { pickup_ready: on ? { at: new Date().toISOString() } : null };
          await orders.updateOrders([{ id: order.id, metadata }]);
          const event = { name: "order.updated", data: { id: order.id }, metadata: {} };
          await pickupReadyEmail({ event, container, pluginOptions: {} } as never);
        };
        const readyEmails = () => sent.filter((s) => /ready/i.test(s.subject));
        brevoDown = true;
        await ready(true);
        brevoDown = false;
        await ready(false);
        await retryFailedEmails(container, inMinutes(10));
        expect(readyEmails()).toEqual([]);
        await ready(true);
        await ready(true);
        expect(readyEmails()).toHaveLength(1);

        // A delivery from before issue 483 that staff had marked "out for delivery" as an order.
        brevoDown = true;
        const { order: delivery } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        await container.resolve(Modules.ORDER).updateOrders(delivery.id, {
          metadata: { tracking: { out_for_delivery_at: new Date().toISOString() } },
        });
        brevoDown = false;
        await retryFailedEmails(container, inMinutes(10));
        const late = sent.find((s) => s.subject === `Order #${delivery.display_id} received`)!;
        expect(late.text).toContain("Thank you, your order is placed");
        expect(late.text).not.toMatch(/We'll call you|Pay cash/);
      });

      it("cancelled during an outage: only the cancellation goes out, the rest is skipped", async () => {
        const container = getContainer();
        await configureEmail(container);
        alertEmails = ["staff@example.test"];
        brevoDown = true;
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        await waitForNotifications(container, 2);
        await cancelOrderWorkflow(container).run({ input: { order_id: order.id } });
        const failed = await waitForNotifications(container, 3);
        expect(failed.map((r) => r.status)).toEqual(["failure", "failure", "failure"]);

        brevoDown = false;
        await retryFailedEmails(container, inMinutes(30));
        const rows = await waitForNotifications(container, 3);
        expect(rows.map((r) => r.status)).toEqual(["success", "success", "success"]);
        expect(sent.map((s) => s.subject)).toEqual([
          `Order #${order.display_id} has been cancelled`,
        ]);
      });
    });
  },
});
