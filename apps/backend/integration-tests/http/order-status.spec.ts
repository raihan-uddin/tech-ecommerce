import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { getStoreStatus, type StoreStatus } from "../../src/lib/order-status";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("order flow and store statuses (#341)", () => {
      beforeEach(async () => {
        await seedRoles(getContainer());
      });

      /** The order as the admin API returns it, run through getStoreStatus. */
      async function statusOf(orderId: string, headers: object) {
        const res = await api.get(
          `/admin/orders/${orderId}?fields=id,status,payment_status,fulfillment_status,*returns,*payment_collections.payments,*items,*fulfillments`,
          { headers, ...ok },
        );
        expect(res.status).toBe(200);
        return { order: res.data.order, status: getStoreStatus(res.data.order) as StoreStatus };
      }

      it("a COD order goes New, Paid, Packed, Shipped, Delivered with the Order manager and Accounts roles", async () => {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const manager = await staffUser(container, "order_manager");
        const post = (path: string, body: object = {}) =>
          api.post(path, body, { headers: manager.headers, ...ok });

        // 1. Placed, cash not collected.
        const placed = await statusOf(order.id, manager.headers);
        expect(placed.order).toMatchObject({
          status: "pending",
          fulfillment_status: "not_fulfilled",
        });
        expect(placed.order.payment_status).not.toBe("captured");
        expect(placed.status).toBe("new");

        // 2. Payment captured ("mark as paid").
        const payment = placed.order.payment_collections[0].payments[0];
        // Marking cash received is Accounts' job (payments.mark_paid), not the Order manager's.
        expect((await post(`/admin/payments/${payment.id}/capture`)).status).toBe(403);
        const accounts = await staffUser(container, "accounts");
        const captured = await api.post(
          `/admin/payments/${payment.id}/capture`,
          {},
          { headers: accounts.headers, ...ok },
        );
        expect(captured.status).toBe(200);
        const paid = await statusOf(order.id, manager.headers);
        expect(paid.order.payment_status).toBe("captured");
        expect(paid.status).toBe("paid");

        // 3. Fulfilment created, not shipped.
        const lines = paid.order.items.map((i: { id: string; quantity: number }) => ({
          id: i.id,
          quantity: Number(i.quantity),
        }));
        expect(
          (await post(`/admin/orders/${order.id}/fulfillments`, { items: lines })).status,
        ).toBe(200);
        const packed = await statusOf(order.id, manager.headers);
        expect(packed.order.fulfillment_status).toBe("fulfilled");
        expect(packed.status).toBe("packed");

        // 4. Handed to the courier.
        const fulfillmentId = packed.order.fulfillments[0].id;
        const shipped = await post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/shipments`,
          {
            items: lines,
            labels: [{ tracking_number: "PA1234", tracking_url: "", label_url: "" }],
            additional_data: { courier: "pathao" },
          },
        );
        expect(shipped.status).toBe(200);
        const onTheWay = await statusOf(order.id, manager.headers);
        expect(onTheWay.order.fulfillment_status).toBe("shipped");
        expect(onTheWay.status).toBe("shipped");

        // 5. Delivered.
        const delivered = await post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/mark-as-delivered`,
        );
        expect(delivered.status).toBe(200);
        const done = await statusOf(order.id, manager.headers);
        expect(done.order.fulfillment_status).toBe("delivered");
        expect(done.status).toBe("delivered");
      });

      it("a COD order can be packed before the cash is in: Packed, not New", async () => {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const manager = await staffUser(container, "order_manager");
        const before = await statusOf(order.id, manager.headers);
        const lines = before.order.items.map((i: { id: string; quantity: number }) => ({
          id: i.id,
          quantity: Number(i.quantity),
        }));
        await api.post(
          `/admin/orders/${order.id}/fulfillments`,
          { items: lines },
          {
            headers: manager.headers,
          },
        );
        const packed = await statusOf(order.id, manager.headers);
        expect(packed.status).toBe("packed");
        expect(packed.order.payment_status).not.toBe("captured");
      });

      it("an order cancelled before fulfilment is Cancelled", async () => {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const manager = await staffUser(container, "order_manager");
        expect((await statusOf(order.id, manager.headers)).status).toBe("new");
        const res = await api.post(
          `/admin/orders/${order.id}/cancel`,
          {},
          {
            headers: manager.headers,
            ...ok,
          },
        );
        expect(res.status).toBe(200);
        const cancelled = await statusOf(order.id, manager.headers);
        expect(cancelled.order.status).toBe("canceled");
        expect(cancelled.status).toBe("cancelled");
      });

      it("a requested return on a delivered order shows Returns", async () => {
        const container = getContainer();
        const { order } = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const owner = await staffUser(container, "owner");
        const post = (path: string, body: object = {}) =>
          api.post(path, body, { headers: owner.headers, ...ok });
        const before = await statusOf(order.id, owner.headers);
        const lines = before.order.items.map((i: { id: string; quantity: number }) => ({
          id: i.id,
          quantity: Number(i.quantity),
        }));
        await post(`/admin/orders/${order.id}/fulfillments`, { items: lines });
        const fulfillmentId = (await statusOf(order.id, owner.headers)).order.fulfillments[0].id;
        await post(`/admin/orders/${order.id}/fulfillments/${fulfillmentId}/shipments`, {
          items: lines,
          labels: [{ tracking_number: "PA1245", tracking_url: "", label_url: "" }],
        });
        await post(`/admin/orders/${order.id}/fulfillments/${fulfillmentId}/mark-as-delivered`);
        expect((await statusOf(order.id, owner.headers)).status).toBe("delivered");

        const created = await post("/admin/returns", { order_id: order.id });
        expect(created.status).toBe(200);
        const returnId = created.data.return.id as string;
        const item = await post(`/admin/returns/${returnId}/request-items`, {
          items: [{ id: lines[0].id, quantity: 1 }],
        });
        expect(item.status).toBe(200);
        const confirmed = await post(`/admin/returns/${returnId}/request`);
        expect(confirmed.status).toBe(200);

        const { order: withReturn, status } = await statusOf(order.id, owner.headers);
        expect(withReturn.returns.map((r: { status: string }) => r.status)).toContain("requested");
        expect(status).toBe("returns");
      });
    });
  },
});
