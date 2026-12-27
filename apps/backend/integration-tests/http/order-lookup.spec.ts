import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

// Guest order lookup (#710). placeOrder checks out with the phone 01700000000 (test data).
const PHONE = "01700000000";
const NOT_FOUND = { type: "not_found", message: "Order not found" };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("POST /store/orders/lookup (#710)", () => {
      beforeEach(async () => {
        resetRateLimits();
        await seedRoles(getContainer());
      });

      const setup = async () => {
        const placed = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          email: null,
        });
        const lookup = (body: object, ip = "203.0.113.5") =>
          api.post("/store/orders/lookup", body, {
            headers: {
              "x-publishable-api-key": placed.seeded.publishableKey,
              "x-forwarded-for": ip,
            },
            validateStatus: () => true,
          });
        /** Staff fulfil the whole order and mark it shipped with this tracking number. */
        const ship = async (orderId: string, trackingNumber: string) => {
          const container = getContainer();
          const query = container.resolve(ContainerRegistrationKeys.QUERY);
          const manager = await staffUser(container, "order_manager");
          const { data } = await query.graph({
            entity: "order",
            fields: ["items.id", "items.quantity"],
            filters: { id: orderId },
          });
          const items = (
            data[0] as unknown as { items: { id: string; quantity: number }[] }
          ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
          await api.post(
            `/admin/orders/${orderId}/fulfillments`,
            { items },
            { headers: manager.headers },
          );
          const { data: withF } = await query.graph({
            entity: "order",
            fields: ["fulfillments.id"],
            filters: { id: orderId },
          });
          const fulfillmentId = (withF[0] as unknown as { fulfillments: { id: string }[] })
            .fulfillments[0]!.id;
          await api.post(
            `/admin/orders/${orderId}/fulfillments/${fulfillmentId}/shipments`,
            {
              items,
              labels: [{ tracking_number: trackingNumber, tracking_url: "", label_url: "" }],
              additional_data: { courier: "pathao" },
            },
            { headers: manager.headers },
          );
          return { fulfillmentId, staff: manager.headers };
        };
        return { ...placed, lookup, ship };
      };

      it("the right number + phone shows status and tracking, with no personal data", async () => {
        const { order, lookup, ship } = await setup();

        const placed = await lookup({ display_id: order.display_id, phone: PHONE });
        expect(placed.status).toBe(200);
        expect(placed.headers["cache-control"]).toBe("no-store");
        expect(placed.data.order).toEqual({
          display_id: order.display_id,
          status: "placed",
          fulfilment: "delivery",
          delivered_at: null,
          shipments: [],
          returns: [],
          exchanges: [],
          // Delivery milestones (issue 789): none set on a new order.
          packed_at: null,
          out_for_delivery_at: null,
          eta: null,
          placed_at: expect.any(String),
          pickup_ready_at: null,
          parcel_did_not_arrive: false,
          // Guest self-cancel (issue 1554): the id and a token that only cancels it.
          can_cancel: true,
          cancel: { order_id: order.id, token: expect.stringMatching(/^\d+\.[0-9a-f]{32}$/) },
        });
        // Other spellings of the same number and phone.
        for (const body of [
          { display_id: `#${order.display_id}`, phone: "+880 1700-000000" },
          { display_id: ` ${order.display_id} `, phone: "০১৭০০০০০০০০" },
        ]) {
          expect((await lookup(body)).status).toBe(200);
        }

        // Shipped with a tracking number: courier and number appear.
        await ship(order.id, "PA1234");
        const shipped = await lookup({ display_id: order.display_id, phone: PHONE });
        expect(shipped.data.order).toMatchObject({
          status: "shipped",
          shipments: [{ courier: "Pathao", tracking_number: "PA1234" }],
        });

        // Issue 505: the courier's tracking number + phone finds the same order. A parcel booked
        // by hand has no courier status.
        const byNumber = await lookup({ tracking_number: " PA1234 ", phone: PHONE });
        expect(byNumber.status).toBe(200);
        expect(byNumber.data).toEqual(shipped.data);
        expect(shipped.data.order.shipments[0]).toMatchObject({
          courier_status: null,
          courier_status_at: null,
        });
        for (const body of [
          { tracking_number: "PA1234", phone: "01711111111" },
          { tracking_number: "PA1235", phone: PHONE },
          { tracking_number: "pa1234", phone: "01711111111" },
          { phone: PHONE },
        ]) {
          const miss = await lookup(body);
          expect(miss.status).toBe(404);
          expect(miss.data).toEqual(NOT_FOUND);
        }

        // Nothing that identifies the shopper; once it cannot be cancelled, no order id either.
        const text = JSON.stringify(shipped.data);
        for (const secret of [order.id, PHONE, "Shopper", "Road 1", "Test camera", "email"]) {
          expect(text).not.toContain(secret);
        }
        expect(shipped.data.order).toMatchObject({ can_cancel: false, cancel: null });
        expect(Object.keys(shipped.data.order).sort()).toEqual([
          "can_cancel",
          "cancel",
          "delivered_at",
          "display_id",
          "eta",
          "exchanges",
          "fulfilment",
          "out_for_delivery_at",
          "packed_at",
          "parcel_did_not_arrive",
          "pickup_ready_at",
          "placed_at",
          "returns",
          "shipments",
          "status",
        ]);
      });

      it("a wrong phone, a wrong number and unusable input get the same answer", async () => {
        const { order, lookup } = await setup();
        const answers = await Promise.all([
          lookup({ display_id: order.display_id, phone: "01711111111" }),
          lookup({ display_id: order.display_id + 999, phone: PHONE }),
          lookup({ display_id: "abc", phone: PHONE }),
          lookup({ display_id: order.display_id, phone: "12345" }),
          lookup({ display_id: 0, phone: PHONE }),
        ]);
        for (const res of answers) {
          expect(res.status).toBe(404);
          expect(res.data).toEqual(NOT_FOUND);
        }
        expect((await lookup({ display_id: order.display_id })).status).toBe(400);
      });

      it("429 after 5 failed tries for one order number, from any IP; a right answer is not counted", async () => {
        const { order, lookup } = await setup();
        const id = order.display_id;
        for (let i = 0; i < 4; i++) {
          // A new IP and a new wrong phone each time: only the order number repeats.
          expect(
            (await lookup({ display_id: id, phone: `0171000000${i}` }, `198.51.100.${i}`)).status,
          ).toBe(404);
        }
        expect((await lookup({ display_id: id, phone: PHONE })).status).toBe(200);
        expect((await lookup({ display_id: id, phone: "01710000009" })).status).toBe(404);
        const blocked = await lookup({ display_id: `#${id}`, phone: PHONE }, "198.51.100.50");
        expect(blocked.status).toBe(429);
        expect(blocked.headers["retry-after"]).toBe("900");
        // Another order number is not blocked.
        expect((await lookup({ display_id: id + 1, phone: PHONE })).status).toBe(404);
      });

      it("429 after 5 failed tries for one tracking number, from any IP (issue 505)", async () => {
        const { lookup } = await setup();
        for (let i = 0; i < 5; i++) {
          expect(
            (
              await lookup(
                { tracking_number: i % 2 ? "PA9999" : "pa9999", phone: `0171000000${i}` },
                `198.51.100.${i}`,
              )
            ).status,
          ).toBe(404);
        }
        const blocked = await lookup({ tracking_number: "PA9999", phone: PHONE }, "198.51.100.50");
        expect(blocked.status).toBe(429);
        // Order number 999 has its own counter.
        expect((await lookup({ display_id: 999, phone: PHONE })).status).toBe(404);
      });

      it("a tracking number in any letter case finds the caller's own parcel, never another's", async () => {
        const { order, lookup, ship } = await setup();
        await ship(order.id, "DH1234AB");
        const container = getContainer();
        const { order: other } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          email: null,
        });
        await ship(other.id, "dh1234ab");
        const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const phone = (id: string, value: string) =>
          pg.raw(
            `update order_address set phone = ? where id = (select shipping_address_id from "order" where id = ?)`,
            [value, id],
          );
        const found = async (tracking_number: string, by: string) => {
          resetRateLimits();
          const res = await lookup({ tracking_number, phone: by });
          return res.status === 200 ? res.data.order.display_id : res.status;
        };
        await phone(other.id, "01711111111");
        for (const typed of ["DH1234AB", "dh1234ab", " Dh1234aB "]) {
          expect(await found(typed, PHONE)).toBe(order.display_id);
          expect(await found(typed, "01711111111")).toBe(other.display_id);
          expect(await found(typed, "01722222222")).toBe(404);
        }
        // One customer with both spellings: the one typed.
        await phone(other.id, PHONE);
        expect(await found("DH1234AB", PHONE)).toBe(order.display_id);
        expect(await found("dh1234ab", PHONE)).toBe(other.display_id);
      });

      // Issue 1619: hardening of the lookup by tracking number.
      it("by tracking number: older than 60 days, a cancelled parcel and a too-short number get the same 404", async () => {
        const { order, lookup, ship } = await setup();
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        const { fulfillmentId, staff } = await ship(order.id, "PA1234");
        const body = { tracking_number: "PA1234", phone: PHONE };
        const miss = async (b: object) => {
          resetRateLimits(); // 5 misses per phone
          const res = await lookup(b);
          expect(res.status).toBe(404);
          expect(res.data).toEqual(NOT_FOUND);
        };
        expect((await lookup(body)).status).toBe(200);

        // 59 days old: still found. 61 days old: gone.
        const age = (days: number) =>
          pg.raw(`update "order" set created_at = now() - make_interval(days => ?) where id = ?`, [
            days,
            order.id,
          ]);
        await age(59);
        expect((await lookup(body)).status).toBe(200);
        await age(61);
        await miss(body);
        await age(0);
        expect((await lookup(body)).status).toBe(200);

        // A number staff typed before the 6-character rule: never matched by the lookup, still
        // shown on the order found by its number. A number with other characters: the same miss.
        await pg.raw(
          `update fulfillment_label set tracking_number = 'NA' where fulfillment_id = ?`,
          [fulfillmentId],
        );
        for (const tracking_number of ["NA", " PA123 ", "PA12\u000034", "PA12 34"]) {
          await miss({ tracking_number, phone: PHONE });
        }
        // The rule is only for a new label: the old parcel can still be marked delivered.
        const delivered = await api.post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/mark-as-delivered`,
          {},
          { headers: staff, validateStatus: () => true },
        );
        expect(delivered.status).toBe(200);
        const byOrder = await lookup({ display_id: order.display_id, phone: PHONE });
        expect(byOrder.data.order).toMatchObject({
          status: "delivered",
          shipments: [{ tracking_number: "NA" }],
        });
        await pg.raw(
          `update fulfillment_label set tracking_number = 'PA1234' where fulfillment_id = ?`,
          [fulfillmentId],
        );
        expect((await lookup(body)).status).toBe(200);

        // Our own partial index on core's label table (integrations migration).
        const { rows } = await pg.raw(
          `select indexdef from pg_indexes where indexname = 'IDX_technova_fulfillment_label_tracking_number'`,
        );
        expect(rows).toHaveLength(1);
        expect(rows[0].indexdef).toMatch(/\(tracking_number\) WHERE \(deleted_at IS NULL\)/);

        // It came back or is lost (issue 1965): the customer still finds the order with it.
        await pg.raw(
          `update fulfillment set canceled_at = now(), delivered_at = null where id = ?`,
          [fulfillmentId],
        );
        expect((await lookup(body)).data.order).toMatchObject({
          parcel_did_not_arrive: true,
          shipments: [],
        });
        // The parcel was cancelled before it left: its number stops working.
        await pg.raw(`update fulfillment set shipped_at = null where id = ?`, [fulfillmentId]);
        await miss(body);
      });

      it("an unknown tracking number and a real one with the wrong phone run the same queries", async () => {
        const { order, lookup, ship } = await setup();
        await ship(order.id, "PA1234");
        const query = getContainer().resolve(ContainerRegistrationKeys.QUERY);
        const graph = jest.spyOn(query, "graph");
        const shape = async (body: object) => {
          graph.mockClear();
          expect((await lookup(body)).status).toBe(404);
          return graph.mock.calls
            .map(([q]) => q as unknown as { entity: string; fields: string[] })
            .filter((q) => q.entity === "fulfillment" || q.entity === "order")
            .map((q) => [q.entity, q.fields]);
        };
        try {
          const unknown = await shape({ tracking_number: "PA9999", phone: PHONE });
          const wrongPhone = await shape({ tracking_number: "PA1234", phone: "01711111111" });
          expect(unknown.map(([entity]) => entity)).toEqual(["fulfillment", "order"]);
          expect(wrongPhone).toEqual(unknown);
          // The same for an order number that exists and one that does not.
          expect(await shape({ display_id: order.display_id, phone: "01711111112" })).toEqual(
            await shape({ display_id: order.display_id + 999, phone: PHONE }),
          );
        } finally {
          graph.mockRestore();
        }
      });

      it("429 after 30 failed tries from one IP", async () => {
        const { order, lookup } = await setup();
        for (let i = 1; i <= 30; i++) {
          const res = await lookup(
            { display_id: order.display_id + i, phone: `017200000${String(i).padStart(2, "0")}` },
            "198.51.100.77",
          );
          expect(res.status).toBe(404);
        }
        const body = { display_id: order.display_id, phone: PHONE };
        expect((await lookup(body, "198.51.100.77")).status).toBe(429);
        expect((await lookup(body, "198.51.100.78")).status).toBe(200);
      });

      it("an order older than 60 days and a draft order get the same 404", async () => {
        const { order, lookup } = await setup();
        const body = { display_id: order.display_id, phone: PHONE };
        const pg = getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
        expect((await lookup(body)).status).toBe(200);

        await pg.raw(`update "order" set is_draft_order = true where id = ?`, [order.id]);
        const draft = await lookup(body);
        expect(draft.status).toBe(404);
        expect(draft.data).toEqual(NOT_FOUND);
        await pg.raw(`update "order" set is_draft_order = false where id = ?`, [order.id]);

        // 59 days old: still found. 61 days old: gone.
        const age = (days: number) =>
          pg.raw(`update "order" set created_at = now() - make_interval(days => ?) where id = ?`, [
            days,
            order.id,
          ]);
        await age(59);
        expect((await lookup(body)).status).toBe(200);
        await age(61);
        const old = await lookup(body);
        expect(old.status).toBe(404);
        expect(old.data).toEqual(NOT_FOUND);
      });

      it("429 after 120 requests of any kind from one IP, right answers included", async () => {
        const { order, lookup } = await setup();
        const body = { display_id: order.display_id, phone: PHONE };
        for (let i = 0; i < 120; i++) {
          expect((await lookup(body, "198.51.100.90")).status).toBe(200);
        }
        const blocked = await lookup(body, "198.51.100.90");
        expect(blocked.status).toBe(429);
        expect(blocked.headers["retry-after"]).toBe("900");
        expect((await lookup(body, "198.51.100.91")).status).toBe(200);
      });

      it("429 after 5 failed tries for one phone in a day (walking through order numbers)", async () => {
        const { order, lookup } = await setup();
        for (let i = 1; i <= 5; i++) {
          const res = await lookup(
            { display_id: order.display_id + i, phone: PHONE },
            `198.51.100.${i}`,
          );
          expect(res.status).toBe(404);
        }
        const blocked = await lookup({ display_id: order.display_id, phone: PHONE });
        expect(blocked.status).toBe(429);
        expect(blocked.headers["retry-after"]).toBe("86400");
      });
    });
  },
});
