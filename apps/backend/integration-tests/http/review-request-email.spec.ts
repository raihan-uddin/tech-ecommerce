import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { retryFailedEmails } from "../../src/jobs/retry-failed-emails";
import { BREVO_API } from "../../src/lib/email/brevo";
import {
  NothingToReview,
  queueReviewRequests,
  reviewRequestData,
  reviewRequestJob,
  reviewRequestHour,
} from "../../src/lib/email/review-request";
import { stopToken } from "../../src/lib/email-opt-out";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { replaceSettingValue } from "../../src/lib/shop-setting-value";
import { COD_PROVIDER, DELIVERY_DHAKA, type SeedClient } from "../../src/lib/seed-store";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { REVIEWS_MODULE } from "../../src/modules/reviews";
import type ReviewsModuleService from "../../src/modules/reviews/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { stopEmails } from "../helpers/email";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Review request emails (issue 559). Brevo is a fake on `fetch`: no email leaves the test.
// Test data only (example.test addresses).
const realFetch = global.fetch;
type Sent = { to: string; subject: string; text: string; html: string };
let sent: (Sent & { headers?: Record<string, string> })[] = [];
let brevoDown = false;
const DAY_MS = 24 * 60 * 60 * 1000;

async function configureEmail(container: MedusaContainer) {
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

type Row = { to: string; template: string; status: string; idempotency_key: string; data: unknown };
type Settings = {
  listShopSettings(filter: object): Promise<{ id: string }[]>;
  createShopSettings(row: object): Promise<unknown>;
};

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("review request emails (issue 559)", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      let staff: { headers: object };
      let phoneSeq = 0;

      beforeEach(async () => {
        sent = [];
        brevoDown = false;
        const container = getContainer();
        await seedRoles(container);
        await configureEmail(container);
        staff = await staffUser(container, "order_manager");
        jest.spyOn(global, "fetch").mockImplementation(async (url, init) => {
          if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
          if (brevoDown) return new Response("{}", { status: 503 });
          const body = JSON.parse(String(init!.body));
          sent.push({
            to: body.to[0].email,
            subject: body.subject,
            text: body.textContent,
            html: body.htmlContent,
            headers: body.headers,
          });
          return new Response(JSON.stringify({ messageId: `<m${sent.length}@test>` }), {
            status: 201,
          });
        });
      });
      afterEach(() => {
        jest.restoreAllMocks();
        reviewRequestJob.maxPerRun = 20;
        reviewRequestJob.maxPerDay = 50;
      });

      // The job sends only in the daytime: the tests run it at the last noon in Dhaka (06:00 UTC).
      const NOON = new Date();
      NOON.setUTCHours(6, 0, 0, 0);
      if (NOON > new Date()) NOON.setTime(NOON.getTime() - DAY_MS);
      const run = () => queueReviewRequests(getContainer(), NOON);
      /** So many minutes on (the retry job's steps), in the hours a review request may go out. */
      const inMinutes = (min: number) => {
        const soon = new Date(Date.now() + min * 60_000);
        return reviewRequestHour(soon) ? soon : new Date(NOON.getTime() + DAY_MS);
      };
      const blank = { en: "", bn: "" };
      /** The email is off until staff switch it on; here that was long before the orders. */
      const switchedOn = (extra: object = {}) => ({
        templates: { review_request: { email: { enabled: true, subject: blank, body: blank } } },
        review_request_since: "2000-01-01T00:00:00.000Z",
        ...extra,
      });

      const requests = () => sent.filter((s) => /How was your order|কেমন লাগল/.test(s.subject));
      const rows = async () =>
        (
          (await getContainer()
            .resolve(Modules.NOTIFICATION)
            .listNotifications({})) as unknown as Row[]
        ).filter((r) => r.template === "review-request");

      /** Saves a shop setting whether or not it has a row yet. */
      async function saveSetting(key: string, value: Record<string, unknown>) {
        const settings = getContainer().resolve<Settings>("shop_settings");
        const [row] = await settings.listShopSettings({ key });
        // Replace, as the admin route does: the module's own update deep-merges.
        if (row) await replaceSettingValue(getContainer(), row.id, value);
        else await settings.createShopSettings({ key, value });
      }

      /** A customer with an account: its token, id and email. */
      async function account(pk: string, email: string) {
        const phone = `0171${String(1000000 + ++phoneSeq)}`;
        const { data: reg } = await api.post("/auth/customer/phonepass/register", {
          phone,
          password: "test-password-1",
        });
        const created = await api.post(
          "/store/customers",
          { email, first_name: "Test", last_name: "Shopper" },
          {
            headers: {
              authorization: `Bearer ${reg.token as string}`,
              "x-publishable-api-key": pk,
            },
          },
        );
        const { data } = await api.post("/auth/customer/phonepass", {
          identifier: phone,
          password: "test-password-1",
        });
        return {
          authorization: `Bearer ${data.token as string}`,
          id: created.data.customer.id as string,
          email,
        };
      }

      /** An order; with `deliveredDaysAgo`, its one parcel was delivered that long ago. */
      async function order(input: {
        customer?: { authorization: string; email: string };
        email?: string | null;
        locale?: string;
        deliveredDaysAgo?: number;
        seed?: SeedClient;
      }) {
        const container = getContainer();
        const placed = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          locale: input.locale,
          authorization: input.customer?.authorization,
          email: input.customer ? input.customer.email : input.email,
          ...(input.seed && { seed: input.seed }),
        });
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const { data } = await query.graph({
          entity: "order",
          fields: ["items.id", "items.quantity", "items.product_id", "items.product_handle"],
          filters: { id: placed.order.id },
        });
        const lines = (
          data[0] as unknown as {
            items: { id: string; quantity: number; product_id: string; product_handle: string }[];
          }
        ).items;
        let parcel: string | null = null;
        if (input.deliveredDaysAgo !== undefined) {
          const packed = await api.post(
            `/admin/orders/${placed.order.id}/fulfillments`,
            { items: lines.map((i) => ({ id: i.id, quantity: Number(i.quantity) })) },
            opts(staff.headers),
          );
          expect(packed.status).toBe(200);
          const { data: withParcel } = await query.graph({
            entity: "order",
            fields: ["fulfillments.id"],
            filters: { id: placed.order.id },
          });
          parcel = (withParcel[0] as unknown as { fulfillments: { id: string }[] }).fulfillments[0]!
            .id;
          const delivered = await api.post(
            `/admin/orders/${placed.order.id}/fulfillments/${parcel}/mark-as-delivered`,
            {},
            opts(staff.headers),
          );
          expect(delivered.status).toBe(200);
          await container.resolve(Modules.FULFILLMENT).updateFulfillment(parcel, {
            delivered_at: new Date(NOON.getTime() - input.deliveredDaysAgo * DAY_MS),
          });
        }
        return {
          ...placed.order,
          pk: placed.seeded.publishableKey,
          parcel,
          productId: lines[0]!.product_id,
          handle: lines[0]!.product_handle,
        };
      }

      it("asks once, 3 days after delivery, in the order's language; the delay comes from the setting", async () => {
        const container = getContainer();
        const { pk } = await order({});
        const buyer = await account(pk, "buyer@example.test");
        const old = await order({ customer: buyer, locale: "bn", deliveredDaysAgo: 4 });
        const recent = await order({ customer: buyer, deliveredDaysAgo: 1 });

        // A fresh installation: the email is off until staff switch it on.
        expect(await run()).toBe(0);
        expect(await rows()).toEqual([]);
        await saveSetting("notifications", switchedOn());
        // Not at night: 22:00 in Dhaka.
        expect(
          await queueReviewRequests(container, new Date(NOON.getTime() + 10 * 60 * 60 * 1000)),
        ).toBe(0);
        expect(await rows()).toEqual([]);

        // Two runs at the same moment (two workers), then a third: one email.
        await Promise.all([run(), run()]);
        expect(await run()).toBe(0);
        expect(requests()).toHaveLength(1);
        expect(requests()[0]).toMatchObject({
          to: "buyer@example.test",
          subject: `অর্ডার #${old.display_id} কেমন লাগল?`,
        });
        expect(requests()[0]!.text).toContain("রিভিউ লিখুন: Test camera");
        expect(requests()[0]!.text).toMatch(
          new RegExp(`http://localhost:3000(/bn)?/${old.handle}#product-specs`),
        );
        // Ids only in the notification table.
        expect(await rows()).toEqual([
          expect.objectContaining({
            to: "buyer@example.test",
            status: "success",
            idempotency_key: `review-request:${old.id}`,
            data: { order_id: old.id, locale: "bn" },
          }),
        ]);

        // The shop sets the delay to 1 day: the newer order is asked too, in English, once.
        await saveSetting("notifications", switchedOn({ review_request_days: 1 }));
        expect(await run()).toBe(1);
        expect(await run()).toBe(0);
        expect(requests()).toHaveLength(2);
        expect(requests()[1]!.subject).toBe(`How was your order #${recent.display_id}?`);
        expect(requests()[1]!.text).toContain("Write a review: Test camera");
      });

      it("asks nobody who cannot or need not review", async () => {
        const container = getContainer();
        await saveSetting("notifications", switchedOn());
        // A guest (with or without an email) has no account to review with.
        const guest = await order({ email: "guest@example.test", deliveredDaysAgo: 4 });
        await order({ email: null, deliveredDaysAgo: 4 });
        const buyer = await account(guest.pk, "buyer@example.test");
        await order({ customer: buyer }); // not delivered
        await order({ customer: buyer, deliveredDaysAgo: 30 }); // long ago: outside the window
        // The courier is bringing the parcel back.
        const back = await order({ customer: buyer, deliveredDaysAgo: 4 });
        await container.resolve(Modules.FULFILLMENT).updateFulfillment(back.parcel!, {
          metadata: { courier_booking: { status: "returned" } },
        });
        // Refunded, here in part, without a return.
        const refunded = await order({ customer: buyer, deliveredDaysAgo: 4 });
        const { data: paid } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["payment_collections.payments.id"],
          filters: { id: refunded.id },
        });
        const payment = (
          paid[0] as unknown as { payment_collections: { payments: { id: string }[] }[] }
        ).payment_collections[0]!.payments[0]!;
        const payments = container.resolve(Modules.PAYMENT);
        await payments.capturePayment({ payment_id: payment.id });
        await payments.refundPayment({ payment_id: payment.id, amount: 100 });
        // Already reviewed by this customer (any status).
        const reviewed = await order({ customer: buyer, deliveredDaysAgo: 4 });
        await container.resolve<ReviewsModuleService>(REVIEWS_MODULE).createProductReviews({
          product_id: reviewed.productId,
          customer_id: buyer.id,
          rating: 5,
          text: "Works well, clear picture.",
        });

        expect(await run()).toBe(0);
        expect(await rows()).toEqual([]);
        expect(requests()).toEqual([]);
      });

      it("switched off (the email, or product reviews) queues nothing; a failed send is retried, not queued again", async () => {
        const container = getContainer();
        const { pk } = await order({});
        const buyer = await account(pk, "buyer@example.test");
        const asked = await order({ customer: buyer, deliveredDaysAgo: 3.5 });

        await saveSetting("notifications", {
          templates: { review_request: { email: { enabled: false, subject: blank, body: blank } } },
        });
        expect(await run()).toBe(0);
        await saveSetting("notifications", switchedOn());
        await saveSetting("theme", { flags: { reviews: false } });
        expect(await run()).toBe(0);
        expect(await rows()).toEqual([]);
        // The send path checks the reviews switch again, for an email queued before it went off.
        await expect(reviewRequestData(container, { order_id: asked.id })).rejects.toThrow(
          NothingToReview,
        );

        await saveSetting("theme", { flags: { reviews: true } });
        // A shop without the switch of issue 2271: the number is there.
        expect(asked.display_id).toBeGreaterThan(0);
        await expect(reviewRequestData(container, { order_id: asked.id })).resolves.toMatchObject({
          order: { display_id: asked.display_id },
        });
        // No email without an order number (issue 2271).
        const turnNumber = () =>
          container
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw(`update "order" set display_id = -display_id where id = ?`, [asked.id]);
        await turnNumber();
        await expect(reviewRequestData(container, { order_id: asked.id })).rejects.toThrow(
          NothingToReview,
        );
        await turnNumber();

        // On again while Brevo is down: the email is kept as failed and retried by the retry job.
        brevoDown = true;
        expect(await run()).toBe(1);
        expect((await rows()).map((r) => r.status)).toEqual(["failure"]);
        expect(await run()).toBe(0);
        brevoDown = false;
        await retryFailedEmails(container, inMinutes(10));
        expect((await rows()).map((r) => r.status)).toEqual(["success"]);
        expect(requests()).toHaveLength(1);
        // The retried email has its stop link too.
        const { order_id } = (await rows())[0]!.data as { order_id: string };
        const token = stopToken("o", order_id, requests()[0]!.to);
        expect(requests()[0]!.text).toContain(`#token=${token}`);
        expect(await run()).toBe(0);
        expect(requests()).toHaveLength(1);
      });

      it.each(loadAllClients().map((seed) => [seed.id, seed] as const))(
        "%s: carries a link that stops these emails, also in the shop's own template (issue 1738)",
        async (_id, seed) => {
          const { pk } = await order({ seed });
          const buyer = await account(pk, "buyer@example.test");
          const first = await order({ seed, customer: buyer, deliveredDaysAgo: 5 });
          const own = { en: "Please review: {review_url}", bn: "" };
          const before = process.env.STOREFRONT_URL;
          process.env.STOREFRONT_URL = "https://shop.example.test";
          try {
            await saveSetting("notifications", switchedOn());
            expect(await run()).toBe(1);
            await order({ seed, customer: buyer, deliveredDaysAgo: 4 });
            await saveSetting(
              "notifications",
              switchedOn({
                templates: {
                  review_request: { email: { enabled: true, subject: blank, body: own } },
                },
              }),
            );
            expect(await run()).toBe(1);
          } finally {
            if (before === undefined) delete process.env.STOREFRONT_URL;
            else process.env.STOREFRONT_URL = before;
          }
          expect(requests()).toHaveLength(2);
          const [builtin, custom] = requests() as [Sent, Sent];
          const token = stopToken("o", first.id, "buyer@example.test");
          const link = `https://shop.example.test/email-preferences#token=${token}`;
          expect(builtin.text).toContain(`Stop review request emails: ${link}`);
          expect(builtin.html).toContain(`href="${link}"`);
          expect(requests()[0]!.headers).toEqual({
            "List-Unsubscribe": `<https://shop.example.test/api/email-opt-out?token=${token}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            idempotencyKey: expect.any(String), // lib/email/interrupted.ts
          });
          expect(custom.text).toMatch(/^Please review: /);
          for (const part of [custom.text, custom.html])
            expect(part).toContain("https://shop.example.test/email-preferences#token=o.order_");
          // The token is in the email only, not in the notification table.
          expect(JSON.stringify(await rows())).not.toContain(token.split(".")[2]);

          // The link works: no more requests for this address, for any order.
          const stopped = await api.post(
            "/store/email-opt-out",
            { token, action: "stop" },
            opts({ "x-publishable-api-key": pk }),
          );
          expect([stopped.status, stopped.data.topic]).toEqual([200, "reviews"]);
          await order({ seed, customer: buyer, deliveredDaysAgo: 4 });
          expect(await run()).toBe(0);
          expect(await rows()).toHaveLength(2);
        },
      );

      it("a courier booking cancelled before the parcel was sent by hand does not stop it (issue 1882)", async () => {
        const fulfillments = getContainer().resolve(Modules.FULFILLMENT);
        await saveSetting("notifications", switchedOn());
        const { pk } = await order({});
        const buyer = await account(pk, "buyer@example.test");
        const daysAgo = (days: number) => new Date(NOON.getTime() - days * DAY_MS);
        const sentAfterCancel = async (cancelledDaysAgo: number) => {
          const o = await order({ customer: buyer, deliveredDaysAgo: 4 });
          await fulfillments.updateFulfillment(o.parcel!, {
            shipped_at: daysAgo(5),
            metadata: {
              courier_booking: {
                status: "cancelled",
                status_at: daysAgo(cancelledDaysAgo).toISOString(),
                sandbox: true,
              },
            },
          });
          return o;
        };
        await sentAfterCancel(4.5); // cancelled after it was marked shipped: it still counts
        const asked = await sentAfterCancel(5.5);
        expect(await run()).toBe(1);
        expect((await rows()).map((r) => r.data)).toEqual([
          expect.objectContaining({ order_id: asked.id }),
        ]);
        expect(requests()).toHaveLength(1);
      });

      it("asks again right before sending: stopped, or another address, sends nothing (issue 1738)", async () => {
        const container = getContainer();
        const { pk } = await order({});
        const buyer = await account(pk, "buyer@example.test");
        await order({ customer: buyer, deliveredDaysAgo: 5 });
        await saveSetting("notifications", switchedOn());

        // Queued while the email service is down; the address stops them before the next try.
        brevoDown = true;
        expect(await run()).toBe(1);
        brevoDown = false;
        await stopEmails(container, "Buyer@example.test", ["reviews"]);
        await retryFailedEmails(container, inMinutes(10));
        expect(requests()).toEqual([]);
        // Settled, not retried again.
        expect((await rows()).map((r) => r.status)).toEqual(["success"]);

        // The order got another address since: the old one is not written to.
        const other = await account(pk, "other@example.test");
        const moved = await order({ customer: other, deliveredDaysAgo: 4 });
        brevoDown = true;
        expect(await run()).toBe(1);
        brevoDown = false;
        await container
          .resolve(Modules.ORDER)
          .updateOrders([{ id: moved.id, email: "new@example.test" }]);
        await retryFailedEmails(container, inMinutes(10));
        expect(requests()).toEqual([]);
        expect((await rows()).map((r) => r.status)).toEqual(["success", "success"]);
      });

      it("waits when the stop list cannot be read; order emails are not held up (issue 1738)", async () => {
        const container = getContainer();
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const { pk } = await order({});
        const buyer = await account(pk, "buyer@example.test");
        await order({ customer: buyer, deliveredDaysAgo: 5 });
        await saveSetting("notifications", switchedOn());
        brevoDown = true;
        expect(await run()).toBe(1);
        brevoDown = false;
        await order({ customer: buyer, deliveredDaysAgo: 4 });

        await pg.raw(`alter table email_opt_out rename to email_opt_out_away`);
        try {
          // The retry sends nothing, and the job queues nothing it cannot check.
          await retryFailedEmails(container, inMinutes(10));
          expect((await rows()).map((r) => r.status)).toEqual(["failure"]);
          await expect(run()).rejects.toThrow("Could not read whether");
          expect(await rows()).toHaveLength(1);
          expect(requests()).toEqual([]);

          // An order email does not ask, and has no such link.
          await order({ email: "guest@example.test" });
          const toGuest = () => sent.find((s) => s.to === "guest@example.test");
          for (let i = 0; i < 100 && !toGuest(); i++) await new Promise((r) => setTimeout(r, 100));
          expect(toGuest()?.text).toBeTruthy();
          expect(toGuest()!.text).not.toContain("email-preferences");
          expect(toGuest()!.headers).toEqual({ idempotencyKey: expect.any(String) });
        } finally {
          await pg.raw(`alter table email_opt_out_away rename to email_opt_out`);
        }
        await retryFailedEmails(container, inMinutes(30));
        expect(requests()).toHaveLength(1);
      });

      it("queues a backlog a few per run, oldest first", async () => {
        const { pk } = await order({});
        const buyer = await account(pk, "buyer@example.test");
        const newer = await order({ customer: buyer, deliveredDaysAgo: 4 });
        const older = await order({ customer: buyer, deliveredDaysAgo: 5 });
        expect(reviewRequestJob.maxPerRun).toBe(20);
        await saveSetting("notifications", switchedOn());
        reviewRequestJob.maxPerRun = 1;

        expect(await run()).toBe(1);
        expect(requests().map((r) => r.subject)).toEqual([
          `How was your order #${older.display_id}?`,
        ]);
        expect(await run()).toBe(1);
        expect(requests()[1]!.subject).toBe(`How was your order #${newer.display_id}?`);
        expect(await run()).toBe(0);
        expect(requests()).toHaveLength(2);
      });

      it("stops at the limit for 24 hours", async () => {
        const { pk } = await order({});
        const buyer = await account(pk, "buyer@example.test");
        await order({ customer: buyer, deliveredDaysAgo: 4 });
        await order({ customer: buyer, deliveredDaysAgo: 5 });
        await saveSetting("notifications", switchedOn());
        expect(reviewRequestJob.maxPerDay).toBe(50);
        reviewRequestJob.maxPerDay = 1;
        expect(await run()).toBe(1);
        expect(await run()).toBe(0);
        // A day later there is room again. Three days after NOON: the emails carry the real time,
        // which is more than a day after NOON when the test runs across noon.
        expect(
          await queueReviewRequests(getContainer(), new Date(NOON.getTime() + 3 * DAY_MS)),
        ).toBe(1);
      });

      it("asks only for orders delivered after the email was switched on; the server sets the moment", async () => {
        const container = getContainer();
        const { pk } = await order({});
        const buyer = await account(pk, "buyer@example.test");
        const before = await order({ customer: buyer, deliveredDaysAgo: 4 });
        const owner = await staffUser(container, "owner");
        const save = async (enabled: boolean, extra: object = {}) => {
          const res = await api.post(
            "/admin/settings/notifications",
            {
              value: {
                templates: { review_request: { email: { enabled, subject: blank, body: blank } } },
                ...extra,
              },
            },
            opts(owner.headers),
          );
          expect(res.status).toBe(200);
          return res.data.value.review_request_since as string | undefined;
        };

        // A moment sent by the caller is ignored.
        const start = Date.now();
        const since = await save(true, { review_request_since: "2000-01-01T00:00:00.000Z" });
        expect(Date.parse(since!)).toBeGreaterThanOrEqual(start);
        expect(await run()).toBe(0); // delivered 4 days ago, before it was switched on
        await expect(reviewRequestData(container, { order_id: before.id })).rejects.toThrow(
          NothingToReview,
        );

        // Saving something else keeps the moment; off clears it; on again is a new one.
        expect(await save(true, { review_request_days: 1 })).toBe(since);
        expect(await save(false)).toBeUndefined();
        const again = await save(true);
        expect(Date.parse(again!)).toBeGreaterThan(Date.parse(since!));

        // Delivered between the two moments: not asked. After the last one: asked.
        const deliver = (id: string, at: number) =>
          container
            .resolve(Modules.FULFILLMENT)
            .updateFulfillment(id, { delivered_at: new Date(at) });
        await deliver(before.parcel!, Date.parse(since!));
        const after = await order({ customer: buyer, deliveredDaysAgo: 4 });
        await deliver(after.parcel!, Date.parse(again!) + 1000);
        const later = new Date(NOON.getTime() + 5 * DAY_MS);
        expect(await queueReviewRequests(container, later)).toBe(1);
        expect(requests().map((r) => r.subject)).toEqual([
          `How was your order #${after.display_id}?`,
        ]);
      });
    });
  },
});
