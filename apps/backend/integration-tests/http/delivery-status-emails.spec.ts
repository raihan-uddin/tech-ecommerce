import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { syncCourierStatuses } from "../../src/lib/courier-api/booking";
import { fakeCouriers, PATHAO_VALUES } from "../../src/lib/courier-api/__tests__/fixtures";
import { clearPathaoTokens } from "../../src/lib/courier-api/pathao";
import { retry } from "../../src/lib/courier-api/provider";
import { BREVO_API } from "../../src/lib/email/brevo";
import { queueParcelStatusEmail } from "../../src/lib/email/delivery-status-emails";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Parcel status emails (issue 508). Brevo and the couriers are fakes on `fetch`: no email and no
// courier request leaves the test. Test data only (example.test addresses).
const realFetch = global.fetch;
let sent: { to: string; subject: string; text: string }[] = [];

const brevo: typeof fetch = async (url, init) => {
  if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
  const body = JSON.parse(String(init!.body));
  sent.push({ to: body.to[0].email, subject: body.subject, text: body.textContent });
  return new Response(JSON.stringify({ messageId: `<m${sent.length}@test>` }), { status: 201 });
};

async function configure(container: MedusaContainer, slug: string, values: Record<string, string>) {
  const { settings, secrets } = prepareValues(slug, CONNECTORS[slug]!, values);
  await updateConnectorWorkflow(container).run({
    input: { slug, actor: { user_id: null, role: null }, settings, secrets },
  });
}

async function waitFor<T>(fn: () => T | Promise<T>, timeoutMs = 8000): Promise<T> {
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  return fn();
}
/** Long enough for a subscriber to have sent an email that must not be sent. */
const settle = () => new Promise((r) => setTimeout(r, 1500));

type Row = { template: string; status: string; idempotency_key: string; data: unknown };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("parcel status emails (issue 508)", () => {
      const opts = (headers: object) => ({ headers, validateStatus: () => true });
      let courier: ReturnType<typeof fakeCouriers>;

      beforeEach(async () => {
        sent = [];
        const container = getContainer();
        await seedRoles(container);
        clearPathaoTokens();
        retry.delaysMs = [0, 0];
        courier = fakeCouriers(brevo);
        await configure(container, "email", {
          provider: "brevo",
          mode: "sandbox",
          api_key: "test-api-key-0000000000000000-ABCD",
          from_email: "orders@example.test",
          from_name: "Test Shop",
        });
      });
      afterEach(() => jest.restoreAllMocks());

      const subjects = (word: string) => sent.filter((s) => s.subject.includes(word));
      const rows = async (template: string) =>
        (
          (await getContainer()
            .resolve(Modules.NOTIFICATION)
            .listNotifications({})) as unknown as Row[]
        ).filter((r) => r.template === template);

      /** A placed order with the staff who handle it, and its parcel once packed. */
      async function placed(input: { locale?: string; email?: string | null; pickup?: boolean }) {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: input.pickup ? STORE_PICKUP : DELIVERY_DHAKA,
          provider: input.pickup ? SHOWROOM_PROVIDER : COD_PROVIDER,
          locale: input.locale,
          email: input.email,
        });
        const manager = await staffUser(container, "order_manager");
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const pack = async () => {
          const { data } = await query.graph({
            entity: "order",
            fields: ["items.id", "items.quantity"],
            filters: { id: order.id },
          });
          const items = (
            data[0] as unknown as { items: { id: string; quantity: number }[] }
          ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
          const res = await api.post(
            `/admin/orders/${order.id}/fulfillments`,
            { items },
            opts(manager.headers),
          );
          expect(res.status).toBe(200);
          const { data: withParcel } = await query.graph({
            entity: "order",
            fields: ["fulfillments.id"],
            filters: { id: order.id },
          });
          return (withParcel[0] as unknown as { fulfillments: { id: string }[] }).fulfillments[0]!
            .id;
        };
        const outForDelivery = (value: boolean) =>
          api.post(
            `/admin/orders/${order.id}/tracking`,
            { out_for_delivery: value },
            opts(manager.headers),
          );
        const markDelivered = (parcelId: string) =>
          api.post(
            `/admin/orders/${order.id}/fulfillments/${parcelId}/mark-as-delivered`,
            {},
            opts(manager.headers),
          );
        return { container, order, manager, pack, outForDelivery, markDelivered };
      }

      it("courier statuses on a Bangla order: one email per parcel and status, also on a re-run and with two workers", async () => {
        const o = await placed({ locale: "bn" });
        const parcel = await o.pack();
        await configure(o.container, "pathao", PATHAO_VALUES);
        const booked = await api.post(
          `/admin/orders/${o.order.id}/fulfillments/${parcel}/courier-booking`,
          { courier: "pathao" },
          opts(o.manager.headers),
        );
        expect(booked.status).toBe(200);
        const n = o.order.display_id;

        // In transit has no email.
        courier.state.pathaoStatus = "In_Transit";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        await settle();
        expect(await rows("order-out-for-delivery")).toHaveLength(0);

        // Staff tick "out for delivery" first, then the courier reports it for the same parcel:
        // both use the parcel's key, so there is exactly one email.
        expect((await o.outForDelivery(true)).status).toBe(200);
        const out = await waitFor(() => subjects("ডেলিভারি দিতে বের হয়েছে")[0]);
        courier.state.pathaoStatus = "Assigned_for_Delivery";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        expect(out).toMatchObject({
          to: "shopper@example.test",
          subject: `অর্ডার #${n} ডেলিভারি দিতে বের হয়েছে`,
        });
        expect(out!.text).toContain("ফোন চালু রাখুন");
        expect(out!.text).toContain("পণ্য হাতে পাওয়ার পর ক্যাশে পেমেন্ট করবেন।");
        expect(out!.text).toContain("কুরিয়ার: Pathao");

        // The job again, and staff unticking and ticking it again: nothing more.
        expect(await syncCourierStatuses(o.container)).toBe(0);
        expect((await o.outForDelivery(false)).status).toBe(200);
        expect((await o.outForDelivery(true)).status).toBe(200);
        await settle();
        expect(subjects("ডেলিভারি দিতে বের হয়েছে")).toHaveLength(1);
        const stored = await rows("order-out-for-delivery");
        expect(stored).toHaveLength(1);
        // Ids only in the notification table, like the other order emails.
        expect(stored[0]).toMatchObject({
          status: "success",
          idempotency_key: `order-out-for-delivery:${parcel}`,
          data: { order_id: o.order.id, locale: "bn", fulfillment_id: parcel },
        });

        // A failed attempt reported by two workers at the same moment: the unique key lets one in.
        await Promise.all([
          queueParcelStatusEmail(o.container, parcel, "failed_attempt", "test"),
          queueParcelStatusEmail(o.container, parcel, "failed_attempt", "test"),
        ]);
        const failed = await waitFor(() => subjects("ডেলিভারি দেওয়া যায়নি")[0]);
        expect(failed!.subject).toBe(`অর্ডার #${n} ডেলিভারি দেওয়া যায়নি`);
        // Then the job reports it, and the courier's wording changes while the status stays.
        courier.state.pathaoStatus = "Delivery_Failed";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        courier.state.pathaoStatus = "On_Hold";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        await settle();
        expect(subjects("ডেলিভারি দেওয়া যায়নি")).toHaveLength(1);
        expect(await rows("order-delivery-failed")).toHaveLength(1);

        // Delivered: the job marks the parcel delivered, and that event alone queues the email.
        // An SMS template is on, so a second queue call would show as a second SMS line.
        const text = { en: "Order {order_no} delivered", bn: "অর্ডার {order_no} ডেলিভারি হয়েছে" };
        await o.container
          .resolve<{ createShopSettings(row: object): Promise<unknown> }>("shop_settings")
          .createShopSettings({
            key: "notifications",
            value: { templates: { order_delivered: { sms: { enabled: true, body: text } } } },
          });
        const info = jest.spyOn(o.container.resolve(ContainerRegistrationKeys.LOGGER), "info");
        courier.state.pathaoStatus = "Delivered";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        const delivered = await waitFor(() => subjects("ডেলিভারি হয়েছে")[0]);
        expect(delivered!.subject).toBe(`অর্ডার #${n} ডেলিভারি হয়েছে`);
        await settle();
        expect(
          info.mock.calls.filter(([line]) => String(line).includes("sms order_delivered")),
        ).toHaveLength(1);
        await o.container
          .resolve(Modules.EVENT_BUS)
          .emit({ name: "delivery.created", data: { id: parcel } });
        await settle();
        expect(subjects("ডেলিভারি হয়েছে")).toHaveLength(1);
        expect(await rows("order-delivered")).toHaveLength(1);
      });

      it("staff by hand: out for delivery and delivered, once each; a guest without email and a pickup get none", async () => {
        const o = await placed({});
        const n = o.order.display_id;
        // No parcel yet: there is no parcel key to send it under, so nothing is sent.
        expect((await o.outForDelivery(true)).status).toBe(200);
        await settle();
        expect(await rows("order-out-for-delivery")).toEqual([]);

        // Packed (the shop's own delivery, no courier): sent once, under the parcel's key.
        const parcel = await o.pack();
        expect((await o.outForDelivery(false)).status).toBe(200);
        expect((await o.outForDelivery(true)).status).toBe(200);
        const out = await waitFor(() => subjects("out for delivery")[0]);
        expect(out!.subject).toBe(`Order #${n} is out for delivery`);
        expect(out!.text).toContain("Pay cash when it is delivered.");
        expect((await rows("order-out-for-delivery"))[0]).toMatchObject({
          idempotency_key: `order-out-for-delivery:${parcel}`,
          data: { order_id: o.order.id, locale: "en" },
        });
        // Unticked and ticked again: no second email.
        expect((await o.outForDelivery(false)).status).toBe(200);
        expect((await o.outForDelivery(true)).status).toBe(200);
        await settle();
        expect(subjects("out for delivery")).toHaveLength(1);

        expect((await o.markDelivered(parcel)).status).toBe(200);
        const delivered = await waitFor(() => subjects("has been delivered")[0]);
        expect(delivered!.subject).toBe(`Order #${n} has been delivered`);
        expect(delivered!.text).not.toContain("Tracking number");
        await o.container
          .resolve(Modules.EVENT_BUS)
          .emit({ name: "delivery.created", data: { id: parcel } });
        await settle();
        expect(subjects("has been delivered")).toHaveLength(1);

        // A guest who gave a mobile number only: nothing is queued.
        sent = [];
        const guest = await placed({ email: null });
        const guestParcel = await guest.pack();
        expect((await guest.outForDelivery(true)).status).toBe(200);
        expect((await guest.markDelivered(guestParcel)).status).toBe(200);
        // A store pickup handed over at the counter: no "delivered" email.
        const pickup = await placed({ pickup: true });
        expect((await pickup.markDelivered(await pickup.pack())).status).toBe(200);
        await settle();
        expect(sent.filter((s) => /out for delivery|has been delivered/.test(s.subject))).toEqual(
          [],
        );
        expect(await rows("order-out-for-delivery")).toHaveLength(1);
        expect(await rows("order-delivered")).toHaveLength(1);
      });

      it("a switched-off email queues nothing; the others still send", async () => {
        const o = await placed({});
        const blank = { en: "", bn: "" };
        await o.container
          .resolve<{ createShopSettings(row: object): Promise<unknown> }>("shop_settings")
          .createShopSettings({
            key: "notifications",
            value: {
              templates: {
                order_out_for_delivery: { email: { enabled: false, subject: blank, body: blank } },
              },
            },
          });
        const parcel = await o.pack();
        expect((await o.outForDelivery(true)).status).toBe(200);
        await settle();
        expect(await rows("order-out-for-delivery")).toEqual([]);
        expect(subjects("out for delivery")).toEqual([]);

        expect((await o.markDelivered(parcel)).status).toBe(200);
        expect(await waitFor(() => subjects("has been delivered")[0])).toBeTruthy();
      });
    });
  },
});
