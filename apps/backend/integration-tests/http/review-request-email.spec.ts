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
} from "../../src/lib/email/review-request";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { replaceSettingValue } from "../../src/lib/shop-setting-value";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { REVIEWS_MODULE } from "../../src/modules/reviews";
import type ReviewsModuleService from "../../src/modules/reviews/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Review request emails (issue 559). Brevo is a fake on `fetch`: no email leaves the test.
// Test data only (example.test addresses).
const realFetch = global.fetch;
let sent: { to: string; subject: string; text: string }[] = [];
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
          sent.push({ to: body.to[0].email, subject: body.subject, text: body.textContent });
          return new Response(JSON.stringify({ messageId: `<m${sent.length}@test>` }), {
            status: 201,
          });
        });
      });
      afterEach(() => {
        jest.restoreAllMocks();
        reviewRequestJob.maxPerRun = 20;
      });

      // The job sends only in the daytime: the tests run it at the last noon in Dhaka (06:00 UTC).
      const NOON = new Date();
      NOON.setUTCHours(6, 0, 0, 0);
      if (NOON > new Date()) NOON.setTime(NOON.getTime() - DAY_MS);
      const run = () => queueReviewRequests(getContainer(), NOON);
      const blank = { en: "", bn: "" };
      /** The email is off until staff switch it on. */
      const switchedOn = (extra: object = {}) => ({
        templates: { review_request: { email: { enabled: true, subject: blank, body: blank } } },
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
      }) {
        const container = getContainer();
        const placed = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          locale: input.locale,
          authorization: input.customer?.authorization,
          email: input.customer ? input.customer.email : input.email,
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
          new RegExp(`http://localhost:3000(/bn)?/${old.handle}#write-review`),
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

        // On again while Brevo is down: the email is kept as failed and retried by the retry job.
        await saveSetting("theme", { flags: { reviews: true } });
        brevoDown = true;
        expect(await run()).toBe(1);
        expect((await rows()).map((r) => r.status)).toEqual(["failure"]);
        expect(await run()).toBe(0);
        brevoDown = false;
        await retryFailedEmails(container, NOON);
        expect((await rows()).map((r) => r.status)).toEqual(["success"]);
        expect(requests()).toHaveLength(1);
        expect(await run()).toBe(0);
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
    });
  },
});
