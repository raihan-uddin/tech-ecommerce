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
        return { ...placed, lookup };
      };

      it("the right number + phone shows status and tracking, with no personal data", async () => {
        const container = getContainer();
        const { order, lookup } = await setup();

        const placed = await lookup({ display_id: order.display_id, phone: PHONE });
        expect(placed.status).toBe(200);
        expect(placed.headers["cache-control"]).toBe("no-store");
        expect(placed.data.order).toEqual({
          display_id: order.display_id,
          status: "placed",
          fulfilment: "delivery",
          delivered_at: null,
          shipments: [],
          // Delivery milestones (issue 789): none set on a new order.
          packed_at: null,
          out_for_delivery_at: null,
          eta: null,
          placed_at: expect.any(String),
          pickup_ready_at: null,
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
        const manager = await staffUser(container, "order_manager");
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["items.id", "items.quantity"],
          filters: { id: order.id },
        });
        const items = (
          data[0] as unknown as { items: { id: string; quantity: number }[] }
        ).items.map((i) => ({ id: i.id, quantity: Number(i.quantity) }));
        await api.post(
          `/admin/orders/${order.id}/fulfillments`,
          { items },
          { headers: manager.headers },
        );
        const { data: withF } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "order",
          fields: ["fulfillments.id"],
          filters: { id: order.id },
        });
        const fulfillmentId = (withF[0] as unknown as { fulfillments: { id: string }[] })
          .fulfillments[0]!.id;
        await api.post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/shipments`,
          {
            items,
            labels: [{ tracking_number: "PA123", tracking_url: "", label_url: "" }],
            additional_data: { courier: "pathao" },
          },
          { headers: manager.headers },
        );
        const shipped = await lookup({ display_id: order.display_id, phone: PHONE });
        expect(shipped.data.order).toMatchObject({
          status: "shipped",
          shipments: [{ courier: "Pathao", tracking_number: "PA123" }],
        });

        // Issue 505: the courier's tracking number + phone finds the same order. A parcel booked
        // by hand has no courier status.
        const byNumber = await lookup({ tracking_number: " PA123 ", phone: PHONE });
        expect(byNumber.status).toBe(200);
        expect(byNumber.data).toEqual(shipped.data);
        expect(shipped.data.order.shipments[0]).toMatchObject({
          courier_status: null,
          courier_status_at: null,
        });
        for (const body of [
          { tracking_number: "PA123", phone: "01711111111" },
          { tracking_number: "PA124", phone: PHONE },
          { tracking_number: "pa123", phone: PHONE },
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
          "fulfilment",
          "out_for_delivery_at",
          "packed_at",
          "pickup_ready_at",
          "placed_at",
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
            (await lookup({ tracking_number: "PA999", phone: `0171000000${i}` }, `198.51.100.${i}`))
              .status,
          ).toBe(404);
        }
        const blocked = await lookup({ tracking_number: "PA999", phone: PHONE }, "198.51.100.50");
        expect(blocked.status).toBe(429);
        // Order number 999 has its own counter.
        expect((await lookup({ display_id: 999, phone: PHONE })).status).toBe(404);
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
