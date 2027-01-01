import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { capturePaymentWorkflow } from "@medusajs/medusa/core-flows";
import { MAX_LABEL_ORDERS } from "../../src/api/admin/parcel-labels/route";
import { formatPrice } from "../../src/lib/email/format";
import { sellerOf, type BusinessSetting } from "../../src/lib/invoice/data";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { alreadyBooked, BOOKING_UNDER_WAY } from "../../src/lib/courier-api/booking";
import { OWN_DELIVERY } from "../../src/lib/couriers";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { pdfText } from "../helpers/pdf-text";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

const [client] = loadAllClients();

// Parcel labels (issue 495). Test data only: the checkout helper's made-up shopper
// ("Test Shopper", 01700000000, Road 1, Dhaka).
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("parcel label PDF (issue 495)", () => {
      const get = (path: string, headers: object) =>
        api.get(path, { headers, responseType: "arraybuffer", validateStatus: () => true });
      const labels = (ids: string[], more = "") =>
        `/admin/parcel-labels?order_ids=${ids.join(",")}${more}`;
      const isPdf = (res: { status: number; headers: Record<string, string>; data: Buffer }) =>
        res.status === 200 &&
        String(res.headers["content-type"]).startsWith("application/pdf") &&
        Buffer.from(res.data).subarray(0, 5).toString() === "%PDF-";
      const pages = (pdf: Buffer) =>
        [
          ...Buffer.from(pdf)
            .toString("latin1")
            .matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g),
        ]
          // The page tree may repeat the box: count page objects, read the size from any box.
          .map((m) => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);
      const pageObjects = (pdf: Buffer) =>
        Buffer.from(pdf)
          .toString("latin1")
          .match(/\/Type \/Page\b/g)!.length;
      const message = (res: { data: Buffer }) =>
        JSON.parse(Buffer.from(res.data).toString()).message as string;
      const prints = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "parcel_label.print" });

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        await seedRoles(container);
        await seedSettings(container, client);
      });

      /** A Cash on Delivery order; `pack` marks it packed (one parcel at the default location). */
      async function order(pack = true) {
        const container = getContainer();
        const placed = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const read = async () => {
          const { data } = await query.graph({
            entity: "order",
            fields: ["total", "items.id", "items.quantity", "fulfillments.id"],
            filters: { id: placed.order.id },
          });
          return data[0] as unknown as {
            total: number;
            items: { id: string; quantity: number }[];
            fulfillments: { id: string }[];
          };
        };
        const lines = (await read()).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        const manager = await staffUser(container, "order_manager");
        if (pack) {
          const packed = await api.post(
            `/admin/orders/${placed.order.id}/fulfillments`,
            { items: lines },
            { headers: manager.headers },
          );
          expect(packed.status).toBe(200);
        }
        const now = await read();
        return {
          ...placed.order,
          total: Number(now.total),
          lines,
          fulfillmentId: now.fulfillments[0]?.id,
          location: placed.seeded.locationIds[0]!,
          manager,
        };
      }

      it("prints a 100 × 150 mm label with the shop, recipient, order, COD, courier and tracking number; the print is audited without personal data", async () => {
        const container = getContainer();
        const o = await order();
        const business = (await container
          .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
          .getSetting("business")) as BusinessSetting;
        const seller = sellerOf(business, "en");
        expect(seller.name).toBeTruthy();
        expect(seller.hotline).toBeTruthy();

        const res = await get(labels([o.id]), o.manager.headers);
        expect(isPdf(res)).toBe(true);
        expect(res.headers["cache-control"]).toContain("no-store");
        expect(pageObjects(res.data)).toBe(1);
        expect(pages(res.data)[0]).toEqual([283, 425]); // 100 × 150 mm in points
        const text = pdfText(res.data);
        for (const shown of [
          seller.name,
          `Phone: ${seller.hotline}`,
          "Test Shopper",
          "01700000000",
          "Road 1, Dhaka",
          `Order #${o.display_id}`,
          "Parcel 1 of 1",
          "Cash to collect (COD)",
          formatPrice(o.total).replace(/[^\d,.]/g, ""),
        ]) {
          expect(text).toContain(shown);
        }
        expect(o.total).toBeGreaterThan(0);
        expect(text).not.toContain("Tracking number");

        // Shipped by hand: the courier and the tracking number are on the label.
        const shipped = await api.post(
          `/admin/orders/${o.id}/fulfillments/${o.fulfillmentId}/shipments`,
          {
            items: o.lines,
            labels: [{ tracking_number: "PA10001", tracking_url: "", label_url: "" }],
            additional_data: { courier: "pathao" },
          },
          { headers: o.manager.headers },
        );
        expect(shipped.status).toBe(200);
        const after = pdfText((await get(labels([o.id], "&locale=bn"), o.manager.headers)).data);
        for (const shown of ["Pathao", "PA10001", "Test Shopper", `#${o.display_id}`]) {
          expect(after).toContain(shown);
        }

        const entries = await prints();
        expect(entries).toHaveLength(2);
        expect(entries[0]).toMatchObject({
          actor_user_id: o.manager.user.id,
          actor_role: "order_manager",
          entity_type: "order",
          entity_id: o.id,
          after: { order_ids: [o.id], fulfillment_ids: [o.fulfillmentId], size: "100x150" },
        });
        const stored = JSON.stringify(entries);
        for (const hidden of ["01700000000", "Road 1", "Shopper"]) {
          expect(stored).not.toContain(hidden);
        }
      });

      /** A Cash on Delivery order of `quantity` units; `pack` makes a parcel of one unit. */
      async function parcels(quantity: number, provider = COD_PROVIDER, option = DELIVERY_DHAKA) {
        const container = getContainer();
        const placed = await placeOrder(api, container, {
          option,
          provider,
          quantity,
        });
        const query = container.resolve(ContainerRegistrationKeys.QUERY);
        const { data } = await query.graph({
          entity: "order",
          fields: ["total", "items.id", "payment_collections.payments.id"],
          filters: { id: placed.order.id },
        });
        const read = data[0] as unknown as {
          total: number;
          items: { id: string }[];
          payment_collections: { payments: { id: string }[] }[];
        };
        const { headers } = await staffUser(container, "owner");
        const base = `/admin/orders/${placed.order.id}/fulfillments`;
        const items = [{ id: read.items[0]!.id, quantity: 1 }];
        const pack = async (body: object = {}) => {
          const res = await api.post(
            `${base}?fields=*fulfillments`,
            { items, ...body },
            { headers },
          );
          const all = res.data.order.fulfillments as { id: string; created_at: string }[];
          return all.sort((x, y) => +new Date(y.created_at) - +new Date(x.created_at))[0]!.id;
        };
        /** Medusa packs a line for delivery only when its product has a shipping profile. */
        const delivery = async (requires_shipping: boolean) => {
          const orders = container.resolve(Modules.ORDER);
          const [line] = await orders.listOrderLineItems({ id: read.items[0]!.id });
          const [profile] = await container.resolve(Modules.FULFILLMENT).listShippingProfiles();
          await container.resolve(ContainerRegistrationKeys.LINK).create({
            [Modules.PRODUCT]: { product_id: line!.product_id! },
            [Modules.FULFILLMENT]: { shipping_profile_id: profile!.id },
          });
          await orders.updateOrderLineItems(line!.id, { requires_shipping });
        };
        const ship = (id: string, tracking_number = "PA10001", courier = "Pathao") =>
          api.post(
            `${base}/${id}/shipments`,
            {
              items,
              labels:
                courier === OWN_DELIVERY
                  ? []
                  : [{ tracking_number, tracking_url: "", label_url: "" }],
              additional_data: { courier },
            },
            { headers, validateStatus: () => true },
          );
        const cancel = (id: string) => api.post(`${base}/${id}/cancel`, {}, { headers });
        const deliver = (id: string, as = headers) =>
          api.post(
            `${base}/${id}/mark-as-delivered`,
            {},
            { headers: as, validateStatus: () => true },
          );
        /** An order edit nobody filled in. */
        const beginEdit = () =>
          api.post("/admin/order-edits", { order_id: placed.order.id }, { headers });
        const saved = async (id: string) => {
          const { data: rows } = await query.graph({
            entity: "fulfillment",
            fields: ["id", "metadata"],
            filters: { id },
          });
          return (rows[0] as unknown as { metadata: Record<string, unknown> | null }).metadata;
        };
        const cash = async () =>
          (await api.get(`/admin/orders/${placed.order.id}/parcel-cash`, { headers })).data as {
            parcels: { id: string; cod_amount: number | null; sent: number | null }[];
            uncollected: number | null;
          };
        const amount = async (id: string) => (await cash()).parcels.find((p) => p.id === id);
        const text = async () => pdfText((await get(labels([placed.order.id]), headers)).data);
        const payment = read.payment_collections[0]!.payments[0]!.id;
        const total = Number(read.total);
        return {
          container,
          id: placed.order.id as string,
          headers,
          base,
          total,
          payment,
          pack,
          delivery,
          ship,
          cancel,
          deliver,
          beginEdit,
          saved,
          cash,
          amount,
          text,
        };
      }
      const taka = (n: number) => formatPrice(n).replace(/[^\d,.]/g, "");
      const count = (t: string, part: string) => t.split(part).length - 1;

      it("cash: the first parcel has it all; what a parcel left with is saved and never changes", async () => {
        const o = await parcels(3);
        // A value in the request is dropped: only the server writes the amount.
        const forged = { cod_amount: 1, courier_booking: { courier: "x", consignment_id: "x" } };
        const a = await o.pack({ metadata: { ...forged, note: "kept" } });
        expect(await o.saved(a)).toEqual({ note: "kept" });
        const b = await o.pack();
        let t = await o.text();
        expect(count(t, taka(o.total))).toBe(1);
        expect(count(t, "Collect no cash")).toBe(1);

        // Parcel 2 leaves with 0, then parcel 1 is cancelled: the cash does not disappear.
        await o.ship(b);
        expect(await o.saved(b)).toMatchObject({ courier: "Pathao", cod_amount: 0 });
        expect((await o.cash()).uncollected).toBe(0);
        await o.cancel(a);
        // No warning: its products are to be packed again, and that parcel collects it (#2433).
        expect((await o.cash()).uncollected).toBe(0);
        expect(await o.amount(b)).toMatchObject({ id: b, cod_amount: 0, sent: 0 });
        // The next parcel packed takes it.
        const c = await o.pack();
        expect(await o.amount(c)).toMatchObject({ id: c, cod_amount: o.total, sent: null });
        expect((await o.cash()).uncollected).toBe(0);
        await o.ship(c);
        expect(await o.saved(c)).toMatchObject({ cod_amount: o.total });
        t = await o.text();
        expect(count(t, taka(o.total))).toBe(1);
        expect(count(t, "Collect no cash")).toBe(1);
      });

      it("cash: the first parcel is cancelled before the second leaves, which takes over", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        const b = await o.pack();
        expect(await o.amount(b)).toMatchObject({ cod_amount: 0 });
        await o.cancel(a);
        const t = await o.text();
        expect(t).toContain(taka(o.total));
        expect(t).not.toContain("Collect no cash");
        await o.ship(b);
        expect(await o.saved(b)).toMatchObject({ cod_amount: o.total });
      });

      it("cash: two parcels shipped at the same moment, only one saves it", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        const b = await o.pack();
        await Promise.all([o.ship(b), o.ship(a)]);
        expect(await o.saved(a)).toMatchObject({ cod_amount: o.total });
        expect(await o.saved(b)).toMatchObject({ cod_amount: 0 });
      });

      it("cash: delivered without being marked shipped: the amounts add up to the order's total", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        const b = await o.pack({ metadata: { note: "kept" } });
        const res = await o.deliver(b);
        expect(res.status).toBe(200);
        expect(res.data.order).toMatchObject({ id: o.id });
        expect(await o.saved(b)).toEqual({ note: "kept", cod_amount: 0 });

        // The parcel with the cash is cancelled: the one its products are packed in next takes it.
        await o.cancel(a);
        expect((await o.cash()).uncollected).toBe(0);
        const c = await o.pack();
        expect(await o.amount(c)).toMatchObject({ cod_amount: o.total });
        expect((await o.cash()).uncollected).toBe(0);
        expect((await o.deliver(c)).status).toBe(200);
        const amounts = [await o.saved(b), await o.saved(c)].map((m) => m!.cod_amount as number);
        expect(amounts).toEqual([0, o.total]);

        // Delivered twice: refused, and the amount stays.
        expect((await o.deliver(c)).status).toBe(400);
        expect(await o.saved(c)).toMatchObject({ cod_amount: o.total });
      });

      it("cash: delivered without being shipped, with an empty change open: it ends, the amount is saved", async () => {
        const o = await parcels(1);
        const a = await o.pack();
        await o.beginEdit();
        expect((await o.deliver(a)).status).toBe(200);
        expect(await o.saved(a)).toMatchObject({ cod_amount: o.total });
        const open = { order_id: o.id, status: ["pending", "requested"] };
        expect(await o.container.resolve(Modules.ORDER).listOrderChanges(open)).toEqual([]);
      });

      it("cash: one parcel is delivered and the other shipped at the same moment: one has it", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        const b = await o.pack();
        const [given, shipped] = await Promise.all([o.deliver(a), o.ship(b)]);
        expect([given.status, shipped.status]).toEqual([200, 200]);
        expect(await o.saved(a)).toMatchObject({ cod_amount: o.total });
        expect(await o.saved(b)).toMatchObject({ cod_amount: 0 });
      });

      it("cash: a delivery that is refused saves nothing", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        const accounts = await staffUser(o.container, "accounts");
        expect((await o.deliver(a, accounts.headers)).status).toBe(403);
        expect((await o.saved(a))?.cod_amount ?? null).toBeNull();

        // Core fails after the amount is saved: it is taken back.
        const pg = o.container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        await pg.raw(
          `alter table fulfillment add constraint test_1890 check (delivered_at is null) not valid`,
        );
        try {
          expect((await o.deliver(a)).status).toBe(500);
        } finally {
          await pg.raw(`alter table fulfillment drop constraint test_1890`);
        }
        expect((await o.saved(a))?.cod_amount ?? null).toBeNull();
        expect(await o.amount(a)).toMatchObject({ cod_amount: o.total, sent: null });

        await o.cancel(a);
        expect((await o.deliver(a)).status).toBe(400);
        expect((await o.saved(a))?.cod_amount ?? null).toBeNull();
      });

      it("cash: an amount saved when the parcel left stays; one that was not certain then stays unknown", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        const b = await o.pack();
        await o.ship(a);
        await o.ship(b);
        await o.container
          .resolve(Modules.FULFILLMENT)
          .updateFulfillment(b, { metadata: { cod_amount: null } });
        for (const id of [a, b]) expect((await o.deliver(id)).status).toBe(200);
        expect(await o.saved(a)).toMatchObject({ courier: "Pathao", cod_amount: o.total });
        expect((await o.saved(b))!.cod_amount ?? null).toBeNull();
      });

      it("cash: booked, cancelled at the courier, then handed over: the amount of now replaces the old one", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        const b = await o.pack();
        const at = new Date(Date.now() - 600_000).toISOString();
        await o.container.resolve(Modules.FULFILLMENT).updateFulfillment(b, {
          metadata: {
            courier_booking: {
              courier: "pathao",
              consignment_id: "T1",
              tracking_number: "T1",
              status: "cancelled",
              booked_at: at,
              status_at: at,
            },
            cod_amount: o.total,
          },
        });
        expect((await o.deliver(b)).status).toBe(200);
        expect(await o.saved(b)).toMatchObject({ cod_amount: 0 });
        expect(await o.amount(a)).toMatchObject({ cod_amount: o.total });
      });

      it.each([
        ["sent by hand", "Sundarban Courier", {}],
        ["sent by hand, after a test booking", "Sundarban Courier", { sandbox: true }],
        ["with our own people", OWN_DELIVERY, {}],
      ])(
        "a booking cancelled at the courier, the other parcel has the cash, then %s: no screen uses the booking (issue 1925)",
        async (_name, courier, mode) => {
          const o = await parcels(2);
          const b = await o.pack();
          const a = await o.pack();
          const at = new Date(Date.now() - 600_000).toISOString();
          const fulfillments = o.container.resolve(Modules.FULFILLMENT);
          await fulfillments.updateFulfillment(a, {
            metadata: {
              courier_booking: {
                courier: "pathao",
                consignment_id: "OLD-0001",
                tracking_number: "OLD-0001",
                status: "cancelled",
                raw_status: "Cancelled",
                booked_at: at,
                status_at: at,
                ...mode,
              },
              cod_amount: o.total,
            },
          });
          expect((await o.ship(b, "PATHAO-B1")).status).toBe(200);
          expect(await o.saved(b)).toMatchObject({ cod_amount: o.total });
          expect(await o.amount(a)).toMatchObject({ cod_amount: 0, sent: null });
          expect(await o.text()).not.toContain("OLD-0001");

          const own = courier === OWN_DELIVERY;
          expect((await o.ship(a, "SUNDARBAN-A1", courier)).status).toBe(200);
          expect(await o.saved(a)).toMatchObject({ courier, cod_amount: 0 });
          expect(await o.amount(a)).toMatchObject({ cod_amount: 0, sent: 0 });
          expect(await o.cash()).toMatchObject({ uncollected: 0 });
          const label = await o.text();
          expect(label).not.toContain("OLD-0001");
          if (!own) expect(label).toContain("SUNDARBAN-A1");
          expect(count(label, taka(o.total))).toBe(1);
          expect(count(label, "Collect no cash")).toBe(1);

          const row = async (id: string) =>
            (await api.get("/admin/shipments", { headers: o.headers })).data.shipments.find(
              (s: { id: string }) => s.id === id,
            );
          expect(await row(a)).toMatchObject({
            group: "on_the_way",
            courier: own ? "Own delivery" : courier,
            tracking_number: own ? null : "SUNDARBAN-A1",
            raw_status: null,
            by_hand: true,
            own_delivery: own,
            sandbox: false,
            cod_amount: 0,
          });
          expect(await row(b)).toMatchObject({ group: "on_the_way", cod_amount: o.total });

          expect((await o.deliver(b)).status).toBe(200);
          expect(await row(b)).toMatchObject({ group: "delivered", cod_amount: o.total });
          const list = await api.get("/admin/cod-cash", { headers: o.headers });
          expect(list.data.orders).toMatchObject([
            { order_id: o.id, courier: "Pathao", tracking_number: "PATHAO-B1", amount: o.total },
          ]);
        },
      );

      it("the booking of the parcel with the cash is cancelled, the other one leaves first: one of them has it (issue 1925)", async () => {
        const o = await parcels(3);
        const a = await o.pack();
        const b = await o.pack();
        const at = new Date(Date.now() - 600_000).toISOString();
        await o.container.resolve(Modules.FULFILLMENT).updateFulfillment(a, {
          metadata: {
            courier_booking: {
              courier: "pathao",
              consignment_id: "OLD-0001",
              tracking_number: "OLD-0001",
              status: "cancelled",
              booked_at: at,
              status_at: at,
            },
            cod_amount: o.total,
          },
        });
        expect((await o.ship(b, "PATHAO-B1")).status).toBe(200);
        expect(await o.saved(b)).toMatchObject({ cod_amount: 0 });
        expect(await o.amount(a)).toMatchObject({ cod_amount: o.total, sent: null });
        // Cancelled here too: the next parcel collects it.
        await o.cancel(a);
        const c = await o.pack();
        expect(await o.amount(c)).toMatchObject({ cod_amount: o.total });
        expect((await o.ship(c, "PATHAO-C1")).status).toBe(200);
        expect(await o.saved(c)).toMatchObject({ cod_amount: o.total });
        expect(await o.cash()).toMatchObject({ uncollected: 0 });
      });

      it("cash: pay at showroom: nothing is saved, the money is taken at the counter", async () => {
        const o = await parcels(1, SHOWROOM_PROVIDER, STORE_PICKUP);
        const a = await o.pack();
        expect((await o.deliver(a)).status).toBe(200);
        expect((await o.saved(a))?.cod_amount ?? null).toBeNull();
      });

      it("cash: a parcel packed without delivery leaves it to the one that is delivered", async () => {
        const o = await parcels(2);
        // Medusa packs products with and without delivery apart. One line stands for both here:
        // what it says when a parcel is packed decides that parcel's kind.
        await o.delivery(false);
        const a = await o.pack();
        await o.delivery(true);
        // Its delivered parcel is still to come.
        expect(await o.amount(a)).toMatchObject({ cod_amount: 0 });
        expect((await o.cash()).uncollected).toBe(0);
        const b = await o.pack();
        expect(await o.amount(a)).toMatchObject({ cod_amount: 0 });
        expect(await o.amount(b)).toMatchObject({ cod_amount: o.total });
        const t = await o.text();
        expect(count(t, taka(o.total))).toBe(1);
        expect(count(t, "Collect no cash")).toBe(1);
        await o.ship(a);
        await o.ship(b);
        expect(await o.saved(a)).toMatchObject({ cod_amount: 0 });
        expect(await o.saved(b)).toMatchObject({ cod_amount: o.total });
        expect((await o.cash()).uncollected).toBe(0);
      });

      it("cash: an order with nothing to deliver has it on the first parcel", async () => {
        const o = await parcels(2);
        await o.delivery(false);
        const a = await o.pack();
        const b = await o.pack();
        expect(await o.amount(a)).toMatchObject({ cod_amount: o.total });
        expect(await o.amount(b)).toMatchObject({ cod_amount: 0 });
        expect(count(await o.text(), taka(o.total))).toBe(1);
        await o.ship(a);
        expect(await o.saved(a)).toMatchObject({ cod_amount: o.total });
      });

      it("cash: shipping by hand waits for a booking under way, and settles an old one", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        const b = await o.pack();
        const marker = (at: Date) =>
          o.container.resolve(Modules.FULFILLMENT).updateFulfillment(a, {
            metadata: {
              courier_booking_pending: { courier: "pathao", reference: "1", at: at.toISOString() },
            },
          });
        await marker(new Date());
        const refused = await o.ship(a);
        expect(refused.status).toBe(400);
        expect(refused.data.message).toBe(BOOKING_UNDER_WAY);
        expect(await o.amount(a)).toMatchObject({ sent: null });

        // Pathao may need more than a minute: still under way.
        await marker(new Date(Date.now() - 90_000));
        expect((await o.ship(a)).data.message).toBe(BOOKING_UNDER_WAY);

        // Later the answer is lost: staff looked at the courier and ship it by hand.
        await marker(new Date(Date.now() - 131_000));
        expect(await o.amount(b)).toMatchObject({ cod_amount: null });
        expect((await o.ship(a)).status).toBe(200);
        expect(await o.saved(a)).toMatchObject({ cod_amount: o.total });
        expect((await o.saved(a))!.courier_booking_pending ?? null).toBeNull();
        expect(await o.amount(b)).toMatchObject({ cod_amount: 0 });
      });

      it("cash: booked but not marked shipped yet: by hand only with the booking's own number", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        const b = await o.pack();
        // What a booking leaves behind when the server stops before it marks the parcel shipped.
        const booked = (at: Date) =>
          o.container.resolve(Modules.FULFILLMENT).updateFulfillment(a, {
            metadata: {
              courier_booking_pending: null,
              courier_booking: {
                courier: "pathao",
                consignment_id: "DD241226ABC123",
                tracking_number: "DD241226ABC123",
                status: "packed",
                raw_status: null,
                booked_at: at.toISOString(),
                status_at: at.toISOString(),
              },
              cod_amount: o.total,
            },
          });
        // Just answered: the booking marks it shipped itself in a moment, even with its own number.
        await booked(new Date());
        for (const number of ["PA10001", "DD241226ABC123"]) {
          const refused = await o.ship(a, number);
          expect(refused.status).toBe(400);
          expect(refused.data.message).toBe(BOOKING_UNDER_WAY);
        }
        // It never did: another number would be a second parcel with the same cash.
        await booked(new Date(Date.now() - 131_000));
        const other = await o.ship(a);
        expect(other.status).toBe(400);
        expect(other.data.message).toBe(alreadyBooked("DD241226ABC123"));
        // Medusa's own shipment route is closed: it has neither the lock nor this check.
        const core = await api.post(
          `/admin/fulfillments/${a}/shipment`,
          { labels: [{ tracking_number: "PA10001", tracking_url: "", label_url: "" }] },
          { headers: o.headers, validateStatus: () => true },
        );
        expect(core.status).toBe(404);
        const [still] = await o.container.resolve(Modules.FULFILLMENT).listFulfillments({ id: a });
        expect(still!.shipped_at).toBeNull();

        // Its number belongs to the courier it was booked with, whatever staff typed.
        expect((await o.ship(a, " DD241226ABC123 ", "RedX")).status).toBe(200);
        expect(await o.saved(a)).toMatchObject({ cod_amount: o.total, courier: "Pathao" });
        expect(await o.amount(b)).toMatchObject({ cod_amount: 0 });
      });

      it("cash: a parcel that left before the amount was kept is never shown as 0", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        await o.ship(a);
        await o.container
          .resolve(Modules.FULFILLMENT)
          .updateFulfillment(a, { metadata: { cod_amount: null } });
        expect(await o.text()).toContain(taka(o.total)); // the only parcel: it has it all
        await o.pack();
        const t = await o.text();
        expect(count(t, "Check with the office")).toBe(2);
        expect(t).not.toContain("Collect no cash");
        expect(await o.cash()).toMatchObject({ uncollected: 0 });
      });

      it("cash: only what is still open, against the order's real balance: an advance, paid, given back", async () => {
        const o = await parcels(1);
        const a = await o.pack();
        const advance = (amount: number, open: number) =>
          api.post(
            `/admin/orders/${o.id}/advance`,
            { amount, open },
            { headers: o.headers, validateStatus: () => true },
          );
        expect((await advance(600, o.total)).status).toBe(200);
        let t = await o.text();
        expect(t).toContain(taka(o.total - 600));
        expect(t).not.toContain(taka(o.total));
        expect((await advance(400, o.total - 600)).status).toBe(200);
        t = await o.text();
        expect(t).toContain(taka(o.total - 1000));
        expect(t).not.toContain(taka(o.total - 600));
        await o.ship(a);
        expect(await o.saved(a)).toMatchObject({ cod_amount: o.total - 1000 });

        // More is paid while it is on its way: staff see what it left with. They cannot record it
        // themselves now (issue 1921), so the money comes in past that rule here.
        expect((await advance(500, o.total - 1000)).data.code).toBe("parcel_sent");
        const paid = (amount: number) =>
          capturePaymentWorkflow(o.container).run({ input: { payment_id: o.payment, amount } });
        await paid(500);
        expect(await o.amount(a)).toMatchObject({ id: a, cod_amount: null, sent: o.total - 1000 });
        expect(await o.text()).toContain("Check with the office");
        await paid(o.total - 1500);
        expect(await o.text()).toContain("Collect no cash");

        // A part given back is written off by Medusa: still nothing to collect. When everything
        // was given back, what is owed is not certain.
        const giveBack = (amount: number) =>
          api.post(`/admin/payments/${o.payment}/refund`, { amount }, { headers: o.headers });
        await giveBack(500);
        expect(await o.text()).toContain("Collect no cash");
        await giveBack(o.total - 500);
        t = await o.text();
        expect(t).toContain("Check with the office");
        expect(t).not.toContain("Collect no cash");
      });

      it("cash: all paid in advance: the label says to collect nothing, also after the parcel left", async () => {
        const o = await parcels(1);
        const a = await o.pack();
        const { status } = await api.post(
          `/admin/orders/${o.id}/advance`,
          { amount: o.total, open: o.total },
          { headers: o.headers },
        );
        expect(status).toBe(200);
        expect(await o.text()).toContain("Collect no cash");
        await o.ship(a);
        expect(await o.text()).toContain("Collect no cash");
      });

      it("prints selected orders together: A4 with four labels a sheet, one label a page at 100 × 150 mm", async () => {
        const first = await order();
        const second = await order();
        const ids = [first.id, second.id];

        const a4 = await get(labels(ids, "&size=a4"), first.manager.headers);
        expect(isPdf(a4)).toBe(true);
        expect(pageObjects(a4.data)).toBe(1);
        expect(pages(a4.data)[0]).toEqual([595, 842]);
        const text = pdfText(a4.data);
        expect(text.indexOf(`Order #${first.display_id}`)).toBeGreaterThan(-1);
        expect(text.indexOf(`Order #${second.display_id}`)).toBeGreaterThan(
          text.indexOf(`Order #${first.display_id}`),
        );

        const thermal = await get(labels(ids), first.manager.headers);
        expect(pageObjects(thermal.data)).toBe(2);
        expect(await prints()).toHaveLength(2);
        expect((await prints()).at(-1)).toMatchObject({ entity_id: null });

        // The log names the orders that were found, not other text in the request (issue 1710).
        expect((await get(labels([first.id, "no-such-order"]), first.manager.headers)).status).toBe(
          200,
        );
        const [logged] = (await prints()).filter((p) => p.entity_id === first.id);
        expect(logged!.after).toMatchObject({ order_ids: [first.id] });
        expect(JSON.stringify(await prints())).not.toContain("no-such-order");
      });

      it("refuses other roles, bad input, too many orders and orders that are not packed; nothing is printed or audited", async () => {
        const container = getContainer();
        const packed = await order();
        const unpacked = await order(false);
        const writer = await staffUser(container, "writer");
        const h = packed.manager.headers;

        expect((await get(labels([packed.id]), writer.headers)).status).toBe(403);
        expect((await get(labels([packed.id]), {})).status).toBe(401);
        expect((await get("/admin/parcel-labels", h)).status).toBe(400);
        expect((await get(labels([packed.id], "&size=a5"), h)).status).toBe(400);
        expect((await get(labels(["order_missing"]), h)).status).toBe(404);
        const tooMany = Array.from({ length: MAX_LABEL_ORDERS + 1 }, (_, i) => `order_${i}`);
        const capped = await get(labels(tooMany), h);
        expect(capped.status).toBe(400);
        expect(message(capped)).toContain(`1 to ${MAX_LABEL_ORDERS}`);
        const notPacked = await get(labels([packed.id, unpacked.id]), h);
        expect(notPacked.status).toBe(400);
        expect(message(notPacked)).toContain(String(unpacked.display_id));
        expect(message(notPacked)).not.toContain("Shopper");

        expect(await prints()).toHaveLength(0);
      });

      it("a parcel the customer has is not printed again while another one waits, also at two locations (issue 2090)", async () => {
        const o = await parcels(2);
        const a = await o.pack();
        await o.ship(a);
        expect((await o.deliver(a)).status).toBe(200);
        const stock = o.container.resolve(Modules.STOCK_LOCATION);
        const elsewhere = (await stock.createStockLocations({ name: "Second warehouse" })).id;
        const b = await o.pack({ location_id: elsewhere });
        const first = await o.container.resolve(Modules.FULFILLMENT).retrieveFulfillment(a);
        const rbac = o.container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const here = await staffUser(o.container, "warehouse_stock");
        await rbac.setUserRole(here.user.id, "warehouse_stock", first.location_id);
        const there = await staffUser(o.container, "warehouse_stock");
        await rbac.setUserRole(there.user.id, "warehouse_stock", elsewhere);

        const refused = await get(labels([o.id]), here.headers);
        expect(refused.status).toBe(403);
        expect(message(refused)).toContain("own location");
        for (const headers of [there.headers, o.headers]) {
          expect(isPdf(await get(labels([o.id]), headers))).toBe(true);
        }
        expect((await prints()).map((e) => e.after)).toEqual([
          expect.objectContaining({ fulfillment_ids: [b] }),
          expect.objectContaining({ fulfillment_ids: [b] }),
        ]);
      });

      it("staff limited to a location print the parcels packed at their own location only", async () => {
        const container = getContainer();
        const o = await order();
        const elsewhere = (
          await container
            .resolve(Modules.STOCK_LOCATION)
            .createStockLocations({ name: "Second warehouse" })
        ).id;
        const rbac = container.resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
        const here = await staffUser(container, "warehouse_stock");
        await rbac.setUserRole(here.user.id, "warehouse_stock", o.location);
        const there = await staffUser(container, "warehouse_stock");
        await rbac.setUserRole(there.user.id, "warehouse_stock", elsewhere);

        expect(isPdf(await get(labels([o.id]), here.headers))).toBe(true);
        const refused = await get(labels([o.id]), there.headers);
        expect(refused.status).toBe(403);
        expect(message(refused)).toContain("own location");
        expect(Buffer.from(refused.data).toString()).not.toContain("Shopper");
        // Unscoped staff are not limited.
        expect(isPdf(await get(labels([o.id]), o.manager.headers))).toBe(true);
        expect((await prints()).map((e) => e.actor_user_id)).toEqual([
          here.user.id,
          o.manager.user.id,
        ]);
      });
    });
  },
});
