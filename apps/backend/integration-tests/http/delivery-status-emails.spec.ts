import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { WorkflowManager } from "@medusajs/framework/orchestration";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { retryFailedEmails } from "../../src/jobs/retry-failed-emails";
import {
  PARCEL_COD_FIELDS,
  parcelCod,
  syncCourierStatuses,
  type OrderRow,
} from "../../src/lib/courier-api/booking";
import {
  FAKE_COURIER,
  FAKE_VALUES,
  installFakeCourier,
} from "../../src/lib/courier-api/__tests__/fake-connector";
import { fakeCouriers, PATHAO_VALUES } from "../../src/lib/courier-api/__tests__/fixtures";
import { clearPathaoTokens } from "../../src/lib/courier-api/pathao";
import { CourierError, retry } from "../../src/lib/courier-api/provider";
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
import { stopEmails } from "../helpers/email";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Parcel status emails (issue 508). Brevo and the couriers are fakes on `fetch`: no email and no
// courier request leaves the test. Test data only (example.test addresses).
const realFetch = global.fetch;
// Live mode against the fake (made-up keys): a test-mode parcel sends the customer nothing.
const PATHAO_LIVE = { ...PATHAO_VALUES, mode: "live" };
let sent: { to: string; subject: string; text: string }[] = [];
let brevoDown = false;

const brevo: typeof fetch = async (url, init) => {
  if (!String(url).startsWith(BREVO_API)) return realFetch(url, init);
  if (brevoDown) return new Response("{}", { status: 503 });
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
        brevoDown = false;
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
      async function placed(input: {
        locale?: string;
        email?: string | null;
        pickup?: boolean;
        quantity?: number;
      }) {
        const container = getContainer();
        const { order, seeded } = await placeOrder(api, container, {
          option: input.pickup ? STORE_PICKUP : DELIVERY_DHAKA,
          provider: input.pickup ? SHOWROOM_PROVIDER : COD_PROVIDER,
          locale: input.locale,
          email: input.email,
          quantity: input.quantity,
        });
        const manager = await staffUser(container, "order_manager");
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const packed: string[] = [];
        /** What the last packed parcel holds. */
        let sending: { id: string; quantity: number }[] = [];
        const lines = async (quantity?: number) => {
          const { data } = await query.graph({
            entity: "order",
            fields: ["items.id", "items.quantity"],
            filters: { id: order.id },
          });
          return (data[0] as unknown as { items: { id: string; quantity: number }[] }).items.map(
            (i) => ({ id: i.id, quantity: quantity ?? Number(i.quantity) }),
          );
        };
        /** Packs one parcel: everything, or `quantity` of the order's line. Returns its id. */
        const pack = async (quantity?: number) => {
          const items = await lines(quantity);
          sending = items;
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
          const parcels = (withParcel[0] as unknown as { fulfillments: { id: string }[] })
            .fulfillments;
          const id = parcels.find((f) => !packed.includes(f.id))!.id;
          packed.push(id);
          return id;
        };
        const path = (parcelId: string) => `/admin/orders/${order.id}/fulfillments/${parcelId}`;
        /** The shop's own people take the parcel. */
        const send = async (parcelId: string) => {
          const res = await api.post(
            `${path(parcelId)}/shipments`,
            { items: sending, labels: [], additional_data: { courier: "own_delivery" } },
            opts(manager.headers),
          );
          expect(res.status).toBe(200);
        };
        /** Staff enter what happened to the parcel (issue 483). */
        const enter = (parcelId: string, status: string) =>
          api.post(
            `${path(parcelId)}/events`,
            { key: randomUUID(), status },
            opts(manager.headers),
          );
        const withdraw = async (parcelId: string, eventId: string) => {
          const res = await api.delete(
            `${path(parcelId)}/events/${eventId}`,
            opts(manager.headers),
          );
          expect(res.status).toBe(200);
        };
        /** What the customer's tracking page gets. */
        const lookup = async () => {
          const res = await api.post(
            "/store/orders/lookup",
            { display_id: order.display_id, phone: "01700000000" },
            opts({ "x-publishable-api-key": seeded.publishableKey }),
          );
          expect(res.status).toBe(200);
          return res.data.order;
        };
        const markDelivered = (parcelId: string) =>
          api.post(
            `/admin/orders/${order.id}/fulfillments/${parcelId}/mark-as-delivered`,
            {},
            opts(manager.headers),
          );
        return {
          container,
          order,
          manager,
          items: lines,
          pack,
          send,
          enter,
          withdraw,
          lookup,
          markDelivered,
        };
      }

      it("courier statuses on a Bangla order: one email per parcel and status, also on a re-run and with two workers", async () => {
        const o = await placed({ locale: "bn" });
        const parcel = await o.pack();
        await configure(o.container, "pathao", PATHAO_LIVE);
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

        // The courier reports this parcel, so staff cannot; its news sends the one email.
        expect((await o.enter(parcel, "out_for_delivery")).status).toBe(400);
        courier.state.pathaoStatus = "Assigned_for_Delivery";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        const out = await waitFor(() => subjects("ডেলিভারি দিতে বের হয়েছে")[0]);
        expect(out).toMatchObject({
          to: "shopper@example.test",
          subject: `অর্ডার #${n} ডেলিভারি দিতে বের হয়েছে`,
        });
        expect(out!.text).toContain("ফোন চালু রাখুন");
        expect(out!.text).toMatch(/এই পার্সেলের জন্য ৳[\d,]+ ক্যাশ প্রস্তুত রাখুন।/);
        expect(out!.text).toContain("কুরিয়ার: Pathao");

        // The job again: nothing more.
        expect(await syncCourierStatuses(o.container)).toBe(0);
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

        // On hold: a failed attempt to the store, without an email.
        courier.state.pathaoStatus = "On_Hold";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        // A failed attempt reported by two workers at the same moment: the unique key lets one in.
        await Promise.all([
          queueParcelStatusEmail(o.container, parcel, "failed_attempt", "test"),
          queueParcelStatusEmail(o.container, parcel, "failed_attempt", "test"),
        ]);
        const failed = await waitFor(() => subjects("ডেলিভারি দেওয়া যায়নি")[0]);
        expect(failed!.subject).toBe(`অর্ডার #${n} ডেলিভারি দেওয়া যায়নি`);
        // Then the job reports it: the same key, nothing more.
        courier.state.pathaoStatus = "Delivery_Failed";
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
        const email = "stopped@example.test";
        const o = await placed({ email });
        const n = o.order.display_id;
        // They stopped review and alert emails: emails about their order still come (issue 1738).
        await stopEmails(getContainer(), email, ["reviews", "alerts"]);
        // Packed but still in the shop: refused, and nothing is sent.
        const parcel = await o.pack();
        expect((await o.enter(parcel, "out_for_delivery")).status).toBe(400);
        await settle();
        expect(await rows("order-out-for-delivery")).toEqual([]);

        // With the shop's own people: sent once, under the parcel's key.
        await o.send(parcel);
        const entered = await o.enter(parcel, "out_for_delivery");
        expect(entered.status).toBe(200);
        const out = await waitFor(() => subjects("out for delivery")[0]);
        expect(out!.subject).toBe(`Order #${n} is out for delivery`);
        expect(out!.text).toMatch(/Please keep ৳[\d,]+ in cash ready for this parcel\./);
        expect((await rows("order-out-for-delivery"))[0]).toMatchObject({
          idempotency_key: `order-out-for-delivery:${parcel}`,
          data: { order_id: o.order.id, locale: "en" },
        });
        // Withdrawn and entered again: no second email.
        await o.withdraw(parcel, entered.data.event.id);
        expect((await o.enter(parcel, "out_for_delivery")).status).toBe(200);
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
        await guest.send(guestParcel);
        expect((await guest.enter(guestParcel, "out_for_delivery")).status).toBe(200);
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

      it("staff by hand while Brevo is down: a withdrawn or overtaken event is not sent later", async () => {
        const o = await placed({});
        const parcel = await o.pack();
        await o.send(parcel);
        await settle(); // the "order sent" email
        brevoDown = true;
        const out = await o.enter(parcel, "out_for_delivery");
        expect((await rows("order-out-for-delivery")).map((r) => r.status)).toEqual(["failure"]);
        await o.withdraw(parcel, out.data.event.id);
        const failed = await o.enter(parcel, "failed_attempt");
        expect(failed.status).toBe(200);
        expect((await rows("order-delivery-failed")).map((r) => r.status)).toEqual(["failure"]);
        brevoDown = false;
        await retryFailedEmails(o.container, new Date(Date.now() + 10 * 60_000));
        await settle();
        expect(subjects("out for delivery")).toEqual([]);
        // The attempt is still the parcel's status, so its email does go out.
        expect(subjects("could not be delivered")).toHaveLength(1);
      });

      it("own delivery: sent and delivered once each, also by the retry job, and none from a courier status", async () => {
        const o = await placed({});
        const parcel = await o.pack();
        await configure(o.container, "pathao", PATHAO_LIVE);
        const fulfillments = o.container.resolve(Modules.FULFILLMENT);
        // Left from a test booking that was cancelled before our own people took the parcel.
        const booking = { courier: "pathao", consignment_id: "DTEST1", tracking_number: "DTEST1" };
        await fulfillments.updateFulfillment(parcel, {
          metadata: { courier_booking: { ...booking, status: "cancelled", sandbox: true } },
        });
        const items = await o.items();
        const states = async (template: string) => (await rows(template)).map((r) => r.status);
        const retryTwice = async () => {
          for (let i = 0; i < 2; i++) {
            await retryFailedEmails(o.container, new Date(Date.now() + 10 * 60_000));
            await settle();
          }
        };

        brevoDown = true;
        const shipped = await api.post(
          `/admin/orders/${o.order.id}/fulfillments/${parcel}/shipments`,
          { items, labels: [], additional_data: { courier: "own_delivery", checked: true } },
          opts(o.manager.headers),
        );
        expect(shipped.status).toBe(200);
        await waitFor(async () => (await states("order-shipped"))[0] === "failure");
        expect(await states("order-shipped")).toEqual(["failure"]);
        brevoDown = false;
        await retryTwice();
        expect(subjects("is on its way")).toHaveLength(1);
        expect(subjects("is on its way")[0]!.text).toContain("Our own team");

        // A courier that still answers about the old booking changes nothing.
        await fulfillments.updateFulfillment(parcel, {
          metadata: { courier_booking: { ...booking, status: "in_transit" } },
        });
        for (const status of ["Assigned_for_Delivery", "Delivery_Failed", "Delivered"]) {
          courier.state.pathaoStatus = status;
          expect(await syncCourierStatuses(o.container)).toBe(0);
        }
        await settle();
        expect(subjects("is on its way")).toHaveLength(1);
        expect(subjects("has been delivered")).toEqual([]);

        brevoDown = true;
        expect((await o.markDelivered(parcel)).status).toBe(200);
        await waitFor(async () => (await states("order-delivered"))[0] === "failure");
        expect(await states("order-delivered")).toEqual(["failure"]);
        brevoDown = false;
        await retryTwice();
        expect(subjects("is on its way")).toHaveLength(1);
        expect(subjects("has been delivered")).toHaveLength(1);
        expect(await rows("order-out-for-delivery")).toEqual([]);
        expect(await rows("order-delivery-failed")).toEqual([]);
      });

      it.each([
        ["test", "by hand"],
        ["live", "by hand"],
        ["test", "own delivery"],
        ["live", "own delivery"],
      ])(
        "a %s booking cancelled first, then sent %s: every email once; cancelled after that it counts (issue 1882)",
        async (mode, how) => {
          const o = await placed({});
          const parcel = await o.pack();
          const cancelBooking = () =>
            o.container.resolve(Modules.FULFILLMENT).updateFulfillment(parcel, {
              metadata: {
                courier_booking: {
                  courier: "pathao",
                  consignment_id: "DT1",
                  tracking_number: "DT1",
                  status: "cancelled",
                  status_at: new Date().toISOString(),
                  ...(mode === "test" && { sandbox: true }),
                },
              },
            });
          await cancelBooking();
          const own = how === "own delivery";
          const shipped = await api.post(
            `/admin/orders/${o.order.id}/fulfillments/${parcel}/shipments`,
            {
              items: await o.items(),
              labels: own ? [] : [{ tracking_number: "RX123456", tracking_url: "", label_url: "" }],
              additional_data: own
                ? { courier: "own_delivery", checked: true }
                : { courier: "redx" },
            },
            opts(o.manager.headers),
          );
          expect(shipped.status).toBe(200);
          await waitFor(() => subjects("is on its way")[0]);
          expect((await o.enter(parcel, "out_for_delivery")).status).toBe(200);
          await waitFor(() => subjects("out for delivery")[0]);
          const tracking = await o.lookup();
          expect(tracking.status).toBe("out_for_delivery");
          expect(tracking.shipments).toHaveLength(1);
          expect(tracking.shipments[0]).toMatchObject({
            tracking_number: own ? null : "RX123456",
            events: [{ status: "out_for_delivery" }],
          });

          // Cancelled now, after it left: as before for a courier's parcel.
          await cancelBooking();
          expect((await o.enter(parcel, "failed_attempt")).status).toBe(own ? 200 : 400);
          expect(await rows("order-delivery-failed")).toHaveLength(own ? 1 : 0);

          expect((await o.markDelivered(parcel)).status).toBe(200);
          const delivered = own || mode === "live" ? 1 : 0;
          if (delivered) await waitFor(() => subjects("has been delivered")[0]);
          await settle();
          expect(subjects("is on its way")).toHaveLength(1);
          expect(subjects("out for delivery")).toHaveLength(1);
          expect(subjects("has been delivered")).toHaveLength(delivered);
        },
      );

      it("booked, cancelled, booked again: a new parcel each time, one email with the last number (issue 1882)", async () => {
        const fake = installFakeCourier();
        try {
          const o = await placed({});
          const parcel = await o.pack();
          await configure(o.container, FAKE_COURIER, FAKE_VALUES);
          const url = `/admin/orders/${o.order.id}/fulfillments/${parcel}/courier-booking`;
          const headers = opts(o.manager.headers);
          const book = (body: object = {}) =>
            api.post(url, { courier: FAKE_COURIER, ...body }, headers);
          const cancel = () => api.post(`${url}/cancel`, { reason: "test" }, headers);

          // The server stops between the booking and marking it shipped, twice.
          const fulfillments = o.container.resolve(Modules.FULFILLMENT);
          const save = fulfillments.updateFulfillment.bind(fulfillments);
          const stopped = jest
            .spyOn(fulfillments, "updateFulfillment")
            .mockImplementation((id, data, context) =>
              (data as { shipped_at?: unknown }).shipped_at
                ? Promise.reject(new Error("stopped"))
                : save(id, data, context),
            );
          for (const count of [1, 2]) {
            expect((await book()).status).toBe(500);
            expect(fake.parcels).toHaveLength(count);
            expect((await cancel()).status).toBe(200);
          }
          stopped.mockRestore();

          // An answer that was lost still stops the next attempt until staff have looked.
          fake.state.fail = new CourierError("Test courier did not answer.");
          expect((await book()).status).toBe(422);
          expect((await book()).status).toBe(400);
          expect(fake.parcels).toHaveLength(2);

          const booked = await book({ checked: true });
          expect(booked.status).toBe(200);
          expect(fake.parcels).toHaveLength(3);
          const numbers = fake.parcels.map((p, i) => `TC${i + 1}-${p.reference}`);
          expect(booked.data.booking).toMatchObject({
            tracking_number: numbers[2],
            status: "packed",
          });
          // Each of them was to collect the order's cash.
          expect(new Set(fake.parcels.map((p) => p.cod_amount)).size).toBe(1);
          expect(fake.parcels[0]!.cod_amount).toBeGreaterThan(0);

          await waitFor(() => subjects("is on its way")[0]);
          await settle();
          const mails = subjects("is on its way");
          expect(mails).toHaveLength(1);
          expect(mails[0]!.text).toContain(numbers[2]);
          for (const old of numbers.slice(0, 2)) expect(mails[0]!.text).not.toContain(old);
        } finally {
          fake.remove();
        }
      });

      it("booked again after a cancel: the cash another parcel left with is not collected twice (issue 1882)", async () => {
        const fake = installFakeCourier();
        try {
          const o = await placed({ quantity: 2 });
          const [first, second] = [await o.pack(1), await o.pack(1)];
          await configure(o.container, FAKE_COURIER, FAKE_VALUES);
          const fulfillments = o.container.resolve(Modules.FULFILLMENT);
          const { data } = await o.container.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "order",
            fields: PARCEL_COD_FIELDS,
            filters: { id: o.order.id },
          });
          const cash = parcelCod(data[0] as unknown as OrderRow, { id: first })!;
          expect(cash).toBeGreaterThan(0);
          // The first parcel's booking was to collect it and was cancelled; the second left with it.
          const at = new Date().toISOString();
          await fulfillments.updateFulfillment(first, {
            metadata: {
              cod_amount: cash,
              courier_booking: {
                courier: "pathao",
                consignment_id: "DT1",
                tracking_number: "DT1",
                status: "cancelled",
                booked_at: at,
                status_at: at,
              },
            },
          });
          await fulfillments.updateFulfillment(second, {
            shipped_at: new Date(),
            metadata: { courier: "redx", cod_amount: cash },
          });
          const booked = await api.post(
            `/admin/orders/${o.order.id}/fulfillments/${first}/courier-booking`,
            { courier: FAKE_COURIER }, // another courier than the cancelled booking's
            opts(o.manager.headers),
          );
          expect(booked.status).toBe(200);
          expect(fake.parcels.map((p) => p.cod_amount)).toEqual([0]);
        } finally {
          fake.remove();
        }
      });

      it("a hold is not a failed attempt; old news is not sent, also by the retry job", async () => {
        const o = await placed({});
        const parcel = await o.pack();
        await configure(o.container, "pathao", PATHAO_LIVE);
        const booked = await api.post(
          `/admin/orders/${o.order.id}/fulfillments/${parcel}/courier-booking`,
          { courier: "pathao" },
          opts(o.manager.headers),
        );
        expect(booked.status).toBe(200);

        // On hold: a failed attempt to the store, but no email. The real one after it sends one.
        courier.state.pathaoStatus = "On_Hold";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        await settle();
        expect(await rows("order-delivery-failed")).toEqual([]);
        courier.state.pathaoStatus = "Delivery_Failed";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        await settle();
        expect(subjects("could not be delivered")).toHaveLength(1);

        // Out for delivery while Brevo is down; it is delivered before the retry job runs.
        brevoDown = true;
        courier.state.pathaoStatus = "Assigned_for_Delivery";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        expect((await rows("order-out-for-delivery")).map((r) => r.status)).toEqual(["failure"]);
        brevoDown = false;
        courier.state.pathaoStatus = "Delivered";
        expect(await syncCourierStatuses(o.container)).toBe(1);
        // Saved as sent before the job's clock is ten minutes ahead: to the job it would look cut off.
        await waitFor(async () => (await rows("order-delivered"))[0]?.status === "success");
        await retryFailedEmails(o.container, new Date(Date.now() + 10 * 60_000));
        await settle();
        expect(subjects("out for delivery")).toEqual([]);
        expect((await rows("order-out-for-delivery")).map((r) => r.status)).toEqual(["success"]);
        expect(subjects("has been delivered")).toHaveLength(1);

        // Nothing is queued for a parcel that is delivered, on its way back, or cancelled.
        const queueBoth = async (id: string) => {
          for (const status of ["out_for_delivery", "failed_attempt"])
            await queueParcelStatusEmail(o.container, id, status, "test");
        };
        const before = (await rows("order-out-for-delivery")).length;
        const byHand = await placed({});
        const late = await byHand.pack();
        expect((await byHand.markDelivered(late)).status).toBe(200);
        await queueBoth(late);
        const back = await (await placed({})).pack();
        const fulfillments = o.container.resolve(Modules.FULFILLMENT);
        for (const status of ["returning", "returned", "cancelled"]) {
          await fulfillments.updateFulfillment(back, { metadata: { courier_booking: { status } } });
          await queueBoth(back);
        }
        await fulfillments.updateFulfillment(back, { metadata: { courier_booking: null } });
        await fulfillments.cancelFulfillment(back);
        await queueBoth(back);
        expect(await rows("order-out-for-delivery")).toHaveLength(before);
        expect(await rows("order-delivery-failed")).toHaveLength(1);
      });

      it("a retried email never follows a newer one: out for delivery and failed attempt, both ways", async () => {
        const book = async () => {
          const o = await placed({});
          const parcel = await o.pack();
          const booked = await api.post(
            `/admin/orders/${o.order.id}/fulfillments/${parcel}/courier-booking`,
            { courier: "pathao" },
            opts(o.manager.headers),
          );
          expect(booked.status).toBe(200);
          return o.container;
        };
        const container = getContainer();
        await configure(container, "pathao", PATHAO_LIVE);
        const report = async (status: string) => {
          courier.state.pathaoStatus = status;
          expect(await syncCourierStatuses(container)).toBe(1);
        };
        const words = () =>
          sent.flatMap((s) => /out for delivery|could not be delivered/.exec(s.subject) ?? []);

        // Out for delivery while Brevo is down, then the attempt fails, then the retry job.
        await book();
        brevoDown = true;
        await report("Assigned_for_Delivery");
        brevoDown = false;
        await report("Delivery_Failed");
        await retryFailedEmails(container, new Date(Date.now() + 10 * 60_000));
        await settle();
        expect(words()).toEqual(["could not be delivered"]);
        expect((await rows("order-out-for-delivery")).map((r) => r.status)).toEqual(["success"]);
        await report("Delivered");
        await waitFor(() => subjects("has been delivered")[0]);

        // Out for delivery while Brevo is down, then only on hold: it still goes out.
        sent = [];
        await book();
        brevoDown = true;
        await report("Assigned_for_Delivery");
        brevoDown = false;
        await report("On_Hold");
        await retryFailedEmails(container, new Date(Date.now() + 10 * 60_000));
        await settle();
        expect(words()).toEqual(["out for delivery"]);
        await report("Delivered");
        await waitFor(() => subjects("has been delivered")[0]);

        // The failed attempt while Brevo is down, then out for delivery again, then the retry job.
        sent = [];
        await book();
        await report("Assigned_for_Delivery");
        brevoDown = true;
        await report("Delivery_Failed");
        brevoDown = false;
        await report("Assigned_for_Delivery");
        await retryFailedEmails(container, new Date(Date.now() + 10 * 60_000));
        await settle();
        expect(words()).toEqual(["out for delivery"]);
        expect((await rows("order-delivery-failed")).map((r) => r.status)).toEqual([
          "success",
          "success",
        ]);
      });

      it("an order in two parcels: each email names its parcel; only the one with the cash asks for it", async () => {
        const o = await placed({ quantity: 2 });
        const n = o.order.display_id;
        const first = await o.pack(1);
        const second = await o.pack(1);
        const { data } = await o.container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: PARCEL_COD_FIELDS,
          filters: { id: o.order.id },
        });
        const cod_amount = parcelCod(data[0] as unknown as OrderRow, { id: first });
        expect(cod_amount).toBeGreaterThan(0);
        await o.container.resolve(Modules.FULFILLMENT).updateFulfillment(first, {
          metadata: { courier_booking: { courier: "pathao", consignment_id: "T1" }, cod_amount },
        });
        await queueParcelStatusEmail(o.container, first, "out_for_delivery", "test");
        await o.send(second);
        expect((await o.enter(second, "out_for_delivery")).status).toBe(200);
        expect(subjects("out for delivery").map((s) => s.subject)).toEqual([
          `Parcel 1 of 2 of order #${n} is out for delivery`,
          `Parcel 2 of 2 of order #${n} is out for delivery`,
        ]);
        const [one, two] = subjects("out for delivery");
        expect(one!.text).toMatch(/Please keep ৳[\d,]+ in cash ready for this parcel\./);
        expect(two!.text).not.toMatch(/cash|৳0/i);

        expect((await o.markDelivered(first)).status).toBe(200);
        const delivered = await waitFor(() => subjects("has been delivered")[0]);
        expect(delivered!.subject).toBe(`Parcel 1 of 2 of order #${n} has been delivered`);
        expect(delivered!.text).not.toContain("Your order has been delivered");
      });

      it("1 of 2 units packed: 'part of' the order; whole again once the other unit is removed", async () => {
        const o = await placed({ quantity: 2 });
        const n = o.order.display_id;
        const parcel = await o.pack(1);
        await o.send(parcel);
        expect((await o.enter(parcel, "out_for_delivery")).status).toBe(200);
        const out = await waitFor(() => subjects("out for delivery")[0]);
        expect(out!.subject).toBe(`Part of order #${n} is out for delivery`);
        expect(out!.text).toContain("Part of your order is out for delivery");

        // The unit that is not packed is taken off the order: the parcel is the whole order.
        const edit = async (path: string, body: object = {}) => {
          const res = await api.post(`/admin/order-edits${path}`, body, opts(owner.headers));
          expect([path, res.status]).toEqual([path, 200]);
        };
        const owner = await staffUser(o.container, "owner");
        const { data } = await o.container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["items.id"],
          filters: { id: o.order.id },
        });
        const [item] = (data[0] as unknown as { items: { id: string }[] }).items;
        await edit("", { order_id: o.order.id });
        await edit(`/${o.order.id}/items/item/${item!.id}`, { quantity: 1 });
        await edit(`/${o.order.id}/request`);
        await edit(`/${o.order.id}/confirm`);
        expect((await o.markDelivered(parcel)).status).toBe(200);
        const delivered = await waitFor(() => subjects("has been delivered")[0]);
        expect(delivered!.subject).toBe(`Order #${n} has been delivered`);
      });

      it("a courier's callback alone sends the email; the status job after it sends none", async () => {
        const fake = installFakeCourier();
        try {
          const o = await placed({});
          const parcel = await o.pack();
          await configure(o.container, FAKE_COURIER, FAKE_VALUES);
          const booked = await api.post(
            `/admin/orders/${o.order.id}/fulfillments/${parcel}/courier-booking`,
            { courier: FAKE_COURIER },
            opts(o.manager.headers),
          );
          expect(booked.status).toBe(200);
          const consignment = `TC1-${o.order.display_id}`;

          fake.state.status = "out_for_delivery";
          const hook = await api.post(
            `/hooks/couriers/${FAKE_COURIER}`,
            { consignment, reference: String(o.order.display_id), status: "out_for_delivery" },
            opts({ "x-test-secret": FAKE_VALUES.webhook_secret }),
          );
          expect(hook.status).toBe(202);
          await waitFor(() => subjects("out for delivery")[0]);
          // Asked once, by the callback. The shop's own status job, every quarter of an hour, would
          // ask too; the test app starts without schedules (issue 2084, helpers/no-schedules.ts).
          expect(WorkflowManager.getWorkflow("job-courier-status")).toBeUndefined();
          expect(fake.calls.filter((c) => c.startsWith("track "))).toHaveLength(1);

          // The job asks the courier again: nothing new, no second email.
          expect(await syncCourierStatuses(o.container)).toBe(0);
          await settle();
          expect(fake.calls.filter((c) => c.startsWith("track "))).toHaveLength(2);
          expect(subjects("out for delivery")).toHaveLength(1);
          expect(await rows("order-out-for-delivery")).toHaveLength(1);
        } finally {
          fake.remove();
        }
      });

      it("a parcel booked in the courier's test mode: no email, whatever the courier or staff report", async () => {
        const fake = installFakeCourier();
        try {
          const o = await placed({});
          const parcel = await o.pack();
          await configure(o.container, FAKE_COURIER, { ...FAKE_VALUES, mode: "sandbox" });
          const booked = await api.post(
            `/admin/orders/${o.order.id}/fulfillments/${parcel}/courier-booking`,
            { courier: FAKE_COURIER },
            opts(o.manager.headers),
          );
          expect(booked.data.booking).toMatchObject({ sandbox: true });
          for (const status of ["out_for_delivery", "delivered"] as const) {
            fake.state.status = status;
            expect(await syncCourierStatuses(o.container)).toBe(1);
          }
          await settle();
          expect(await rows("order-out-for-delivery")).toEqual([]);
          expect(await rows("order-delivered")).toEqual([]);
          expect(await rows("order-shipped")).toEqual([]);
        } finally {
          fake.remove();
        }
      });

      it("the retry job sends nothing for a parcel booked in test mode after its email had failed", async () => {
        const o = await placed({});
        const parcel = await o.pack();
        brevoDown = true;
        await o.send(parcel);
        await waitFor(async () => (await rows("order-shipped")).length); // before Brevo is up again
        expect((await o.enter(parcel, "out_for_delivery")).status).toBe(200);
        await queueParcelStatusEmail(o.container, parcel, "delivered", "test");
        brevoDown = false;
        const statuses = async () =>
          [...(await rows("order-out-for-delivery")), ...(await rows("order-delivered"))].map(
            (r) => r.status,
          );
        expect(await statuses()).toEqual(["failure", "failure"]);
        await o.container.resolve(Modules.FULFILLMENT).updateFulfillment(parcel, {
          metadata: {
            courier: null, // no longer our own delivery: there a test booking does not count
            courier_booking: { courier: "pathao", status: "packed", sandbox: true },
          },
        });
        sent = [];
        await retryFailedEmails(o.container, new Date(Date.now() + 10 * 60_000));
        await settle();
        expect(sent).toEqual([]);
        // Settled, so no later run tries again.
        expect(await statuses()).toEqual(["success", "success"]);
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
        await o.send(parcel);
        expect((await o.enter(parcel, "out_for_delivery")).status).toBe(200);
        await settle();
        expect(await rows("order-out-for-delivery")).toEqual([]);
        expect(subjects("out for delivery")).toEqual([]);

        expect((await o.markDelivered(parcel)).status).toBe(200);
        expect(await waitFor(() => subjects("has been delivered")[0])).toBeTruthy();
      });
    });
  },
});
