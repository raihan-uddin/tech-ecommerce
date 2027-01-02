import { Modules } from "@medusajs/framework/utils";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { CSV_HEADER, QUEUE_PACK_HEADER, type QueueRow } from "../../src/lib/order-queue";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  DELIVERY_OUTSIDE,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { waitForAuditEntries } from "../helpers/audit";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("order queue (#342)", () => {
      beforeEach(async () => {
        await seedRoles(getContainer());
      });

      it("counts and filters match the orders; bulk pack creates fulfilments; export needs its key", async () => {
        const container = getContainer();
        const inside = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const outside = await placeOrder(api, container, {
          option: DELIVERY_OUTSIDE,
          provider: COD_PROVIDER,
        });
        const pickup = await placeOrder(api, container, {
          option: STORE_PICKUP,
          provider: SHOWROOM_PROVIDER,
        });
        const manager = await staffUser(container, "order_manager");
        const support = await staffUser(container, "support_readonly");
        const accounts = await staffUser(container, "accounts");
        const writer = await staffUser(container, "writer");
        const queue = async (query = "", headers: object = support.headers) => {
          const res = await api.get(`/admin/order-queue${query}`, { headers, ...ok });
          return res as {
            status: number;
            data: {
              orders: QueueRow[];
              count: number;
              counts: Record<string, number>;
              districts: string[];
              capped: boolean;
            };
          };
        };
        const idsOf = async (query: string) =>
          (await queue(query)).data.orders.map((o) => o.id).sort();

        // Reading: orders.view; a role without it is refused.
        expect((await queue("", writer.headers)).status).toBe(403);
        const all = await queue();
        expect(all.status).toBe(200);
        expect(all.data).toMatchObject({
          count: 3,
          capped: false,
          districts: ["Dhaka"],
          counts: { all: 3, new: 3, paid: 0, packed: 0, shipped: 0, delivered: 0, cancelled: 0 },
        });
        // Newest first.
        expect(all.data.orders.map((o) => o.id)).toEqual([
          pickup.order.id,
          outside.order.id,
          inside.order.id,
        ]);

        // Filters.
        expect(await idsOf("?payment=showroom")).toEqual([pickup.order.id]);
        expect(await idsOf("?delivery=pickup")).toEqual([pickup.order.id]);
        expect(await idsOf("?delivery=inside_dhaka")).toEqual([inside.order.id]);
        expect(await idsOf("?delivery=outside_dhaka")).toEqual([outside.order.id]);
        expect(await idsOf("?payment=cod")).toEqual([inside.order.id, outside.order.id].sort());
        expect(await idsOf("?from=2000-01-01&to=2000-01-02")).toEqual([]);
        expect((await queue("?payment=card")).status).toBe(400);
        expect((await queue("?from=yesterday")).status).toBe(400);

        // COD call result (saved by the Order helper's route).
        const called = await api.post(
          `/admin/orders/${inside.order.id}/cod-call`,
          { outcome: "confirmed", note: "" },
          { headers: manager.headers, ...ok },
        );
        expect(called.status).toBe(200);
        expect(await idsOf("?cod_call=confirmed")).toEqual([inside.order.id]);
        expect(await idsOf("?cod_call=none")).toEqual([outside.order.id]);

        // Bulk "mark packed": the screen posts each row's `to_pack` to the core fulfilment route.
        const rows = (await queue("?payment=cod")).data.orders;
        for (const row of rows) {
          expect(row.to_pack.length).toBeGreaterThan(0);
          const refused = await api.post(
            `/admin/orders/${row.id}/fulfillments`,
            { items: row.to_pack },
            { headers: support.headers, ...ok },
          );
          expect(refused.status).toBe(403);
          const packed = await api.post(
            `/admin/orders/${row.id}/fulfillments`,
            { items: row.to_pack },
            { headers: manager.headers, ...ok },
          );
          expect(packed.status).toBe(200);
        }
        const after = await queue();
        expect(after.data.counts).toMatchObject({ all: 3, new: 1, packed: 2 });
        expect(await idsOf("?tab=packed")).toEqual([inside.order.id, outside.order.id].sort());
        expect((await queue("?tab=packed")).data.orders.every((o) => !o.to_pack.length)).toBe(true);
        // The tab counts follow the other filters.
        expect((await queue("?tab=new&payment=cod")).data).toMatchObject({
          count: 0,
          counts: { all: 2, new: 0, packed: 2 },
        });
        // Each packed order is in the audit log (core write audit).
        const audit = await waitForAuditEntries(
          container,
          { action: "order.fulfillments", entity_id: rows.map((r) => r.id) },
          rows.length,
        );
        expect(new Set(audit.map((a) => a.entity_id)).size).toBe(2);

        // Export: customers.export as well as orders.view.
        const exportAs = (headers: object, query = "") =>
          api.get(`/admin/order-queue/export${query}`, { headers, ...ok });
        expect((await exportAs(support.headers)).status).toBe(403);
        expect((await exportAs(manager.headers)).status).toBe(403);
        const csv = await exportAs(accounts.headers, "?tab=packed");
        expect(csv.status).toBe(200);
        expect(String(csv.headers["content-type"])).toContain("text/csv");
        const lines = String(csv.data).replace("﻿", "").trimEnd().split("\r\n");
        expect(lines[0]).toBe(CSV_HEADER.join(","));
        expect(lines).toHaveLength(3);

        // The activity log says who took how many orders, and nothing about the customers.
        const log = await container
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "orders.export" });
        expect(log).toHaveLength(1);
        expect(log[0]).toMatchObject({ actor_user_id: accounts.user.id, entity_type: "orders" });
        expect(log[0]!.after).toEqual({ file: "order_queue", filters: ["tab"], rows: 2 });
        // "Exports" on the Activity log page finds it.
        const owner = await staffUser(container, "owner");
        const shown = async (action: string) =>
          (await api.get(`/admin/audit?action=${action}`, { headers: owner.headers })).data.entries;
        expect(await shown(".export")).toMatchObject([{ id: log[0]!.id }]);
        expect(await shown("audit.")).toEqual([]);
      });

      it("a cancelled parcel does not cancel the order: it can be packed again (issue 2086)", async () => {
        const container = getContainer();
        const manager = await staffUser(container, "order_manager");
        const support = await staffUser(container, "support_readonly");
        const post = (path: string, body: object = {}, headers: object = manager.headers) =>
          api.post(path, body, { headers, ...ok });
        const queue = async (query = "") =>
          (await api.get(`/admin/order-queue${query}`, { headers: manager.headers, ...ok }))
            .data as { orders: QueueRow[]; counts: Record<string, number> };
        const rowOf = async (id: string) => (await queue()).orders.find((o) => o.id === id)!;
        const parcelsOf = async (id: string) => {
          const { data } = await container.resolve("query").graph({
            entity: "order",
            fields: ["fulfillments.id", "fulfillments.canceled_at"],
            filters: { id },
          });
          return (data[0] as { fulfillments: { id: string; canceled_at: unknown }[] }).fulfillments
            .filter((f) => !f.canceled_at)
            .map((f) => f.id);
        };
        const cancelParcel = (id: string, parcel: string, headers?: object) =>
          post(`/admin/orders/${id}/fulfillments/${parcel}/cancel`, {}, headers);

        // 1. Unpaid cash order: pack, cancel the parcel, pack again.
        const cod = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          quantity: 2,
        });
        const first = await rowOf(cod.order.id);
        expect(first).toMatchObject({ status: "new", to_pack: [{ quantity: 2 }] });
        expect(
          (await post(`/admin/orders/${cod.order.id}/fulfillments`, { items: first.to_pack }))
            .status,
        ).toBe(200);
        expect(await rowOf(cod.order.id)).toMatchObject({ status: "packed", to_pack: [] });
        const [parcel] = await parcelsOf(cod.order.id);
        // Cancelling a parcel is orders.fulfil, like packing.
        expect((await cancelParcel(cod.order.id, parcel!, support.headers)).status).toBe(403);
        expect((await cancelParcel(cod.order.id, parcel!)).status).toBe(200);
        const again = await rowOf(cod.order.id);
        expect(again).toMatchObject({ status: "new", to_pack: first.to_pack });
        expect((await queue()).counts).toMatchObject({ all: 1, new: 1, packed: 0, cancelled: 0 });
        expect((await queue("?tab=cancelled")).orders).toEqual([]);
        expect((await queue("?tab=new")).orders.map((o) => o.id)).toEqual([cod.order.id]);

        // What the customer sees on Track order: an open order, not a cancelled one.
        const tracked = await api.post(
          "/store/orders/lookup",
          { display_id: cod.order.display_id, phone: "01700000000" },
          { headers: { ...cod.headers, "x-forwarded-for": "203.0.113.86" }, ...ok },
        );
        expect(tracked.status).toBe(200);
        expect(tracked.data.order).toMatchObject({ status: "placed", shipments: [] });

        // 2. One of two parcels cancelled: the order stays Packed, the rest can be packed.
        const [line] = again.to_pack;
        const one = { items: [{ id: line!.id, quantity: 1 }] };
        expect((await post(`/admin/orders/${cod.order.id}/fulfillments`, one)).status).toBe(200);
        expect(await rowOf(cod.order.id)).toMatchObject({ status: "packed", to_pack: one.items });
        expect((await post(`/admin/orders/${cod.order.id}/fulfillments`, one)).status).toBe(200);
        const [, second] = await parcelsOf(cod.order.id);
        expect((await cancelParcel(cod.order.id, second!)).status).toBe(200);
        const half = await rowOf(cod.order.id);
        expect(half).toMatchObject({ status: "packed", to_pack: one.items });
        expect(
          (await post(`/admin/orders/${cod.order.id}/fulfillments`, { items: half.to_pack }))
            .status,
        ).toBe(200);
        expect(await rowOf(cod.order.id)).toMatchObject({ status: "packed", to_pack: [] });

        // 3. A paid order goes back to Paid; a pickup order back to New.
        const paid = await placeOrder(api, container, {
          option: DELIVERY_OUTSIDE,
          provider: COD_PROVIDER,
        });
        const { data: found } = await container.resolve("query").graph({
          entity: "order",
          fields: ["payment_collections.payments.id"],
          filters: { id: paid.order.id },
        });
        const payment = (found[0] as { payment_collections: { payments: { id: string }[] }[] })
          .payment_collections[0]!.payments[0]!.id;
        // Test setup only: the money is in, however it came.
        await container.resolve(Modules.PAYMENT).capturePayment({ payment_id: payment });
        const pickup = await placeOrder(api, container, {
          option: STORE_PICKUP,
          provider: SHOWROOM_PROVIDER,
        });
        for (const [id, status] of [
          [paid.order.id, "paid"],
          [pickup.order.id, "new"],
        ] as const) {
          const before = await rowOf(id);
          expect(before.status).toBe(status);
          expect(
            (await post(`/admin/orders/${id}/fulfillments`, { items: before.to_pack })).status,
          ).toBe(200);
          expect((await rowOf(id)).status).toBe("packed");
          const [only] = await parcelsOf(id);
          expect((await cancelParcel(id, only!)).status).toBe(200);
          const after = await rowOf(id);
          expect(after).toMatchObject({ status, to_pack: before.to_pack });
          expect(
            (await post(`/admin/orders/${id}/fulfillments`, { items: after.to_pack })).status,
          ).toBe(200);
        }

        // The money goes back in full before anything is sent: not for "Mark packed". A row
        // loaded before the refund is refused by the server too; the order page can still pack.
        const [packedAgain] = await parcelsOf(paid.order.id);
        expect((await cancelParcel(paid.order.id, packedAgain!)).status).toBe(200);
        const stale = await rowOf(paid.order.id);
        expect(stale.to_pack).toHaveLength(1);
        await container.resolve(Modules.PAYMENT).refundPayment({ payment_id: payment });
        expect(await rowOf(paid.order.id)).toMatchObject({ status: "paid", to_pack: [] });
        const fromQueue = await api.post(
          `/admin/orders/${paid.order.id}/fulfillments`,
          { items: stale.to_pack },
          { headers: { ...manager.headers, [QUEUE_PACK_HEADER]: "pack" }, ...ok },
        );
        expect([fromQueue.status, fromQueue.data.code]).toEqual([409, "order_refunded"]);
        expect(await parcelsOf(paid.order.id)).toEqual([]);
        // The queue's header changes nothing for an order that still holds its money.
        const [other] = await parcelsOf(cod.order.id);
        expect((await cancelParcel(cod.order.id, other!)).status).toBe(200);
        const open = await api.post(
          `/admin/orders/${cod.order.id}/fulfillments`,
          { items: (await rowOf(cod.order.id)).to_pack },
          { headers: { ...manager.headers, [QUEUE_PACK_HEADER]: "pack" }, ...ok },
        );
        expect(open.status).toBe(200);
        expect(
          (await post(`/admin/orders/${paid.order.id}/fulfillments`, { items: stale.to_pack }))
            .status,
        ).toBe(200);

        // 4. A really cancelled order is Cancelled, with nothing to pack.
        const [last] = await parcelsOf(pickup.order.id);
        expect((await cancelParcel(pickup.order.id, last!)).status).toBe(200);
        expect((await post(`/admin/orders/${pickup.order.id}/cancel`)).status).toBe(200);
        expect(await rowOf(pickup.order.id)).toMatchObject({ status: "cancelled", to_pack: [] });
        expect((await queue()).counts).toMatchObject({ all: 3, packed: 2, cancelled: 1, new: 0 });
      });

      it("filters by courier, and by no courier yet (#340)", async () => {
        const container = getContainer();
        const sent = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const waiting = await placeOrder(api, container, {
          option: DELIVERY_OUTSIDE,
          provider: COD_PROVIDER,
        });
        // A pickup order never gets a courier.
        await placeOrder(api, container, { option: STORE_PICKUP, provider: SHOWROOM_PROVIDER });
        const manager = await staffUser(container, "order_manager");
        const accounts = await staffUser(container, "accounts");
        const writer = await staffUser(container, "writer");
        const queue = (query: string, headers: object = manager.headers) =>
          api.get(`/admin/order-queue${query}`, { headers, ...ok }) as Promise<{
            status: number;
            data: { orders: QueueRow[]; count: number; couriers: string[] };
          }>;
        const idsOf = async (query: string) =>
          (await queue(query)).data.orders.map((o) => o.id).sort();

        // Nothing is with a courier yet.
        expect((await queue("")).data.couriers).toEqual([]);
        expect(await idsOf("?courier=none")).toEqual([sent.order.id, waiting.order.id].sort());
        expect(await idsOf("?courier=pathao")).toEqual([]);

        // Pack one order and hand it to a courier, as the order page does.
        const [row] = (await queue(`?delivery=inside_dhaka`)).data.orders;
        expect(row!.id).toBe(sent.order.id);
        const packed = await api.post(
          `/admin/orders/${sent.order.id}/fulfillments`,
          { items: row!.to_pack },
          { headers: manager.headers, ...ok },
        );
        expect(packed.status).toBe(200);
        const { data: found } = await container
          .resolve("query")
          .graph({ entity: "order", fields: ["fulfillments.id"], filters: { id: sent.order.id } });
        const fulfilment = (found[0] as { fulfillments: { id: string }[] }).fulfillments[0]!.id;
        const shipped = await api.post(
          `/admin/orders/${sent.order.id}/fulfillments/${fulfilment}/shipments`,
          {
            items: row!.to_pack,
            labels: [{ tracking_number: "PA10001", tracking_url: "", label_url: "" }],
            additional_data: { courier: "pathao" },
          },
          { headers: manager.headers, ...ok },
        );
        expect(shipped.status).toBe(200);

        const all = await queue("");
        expect(all.data.count).toBe(3);
        expect(all.data.couriers).toEqual(["Pathao"]);
        // By code or by the name the list shows.
        expect(await idsOf("?courier=pathao")).toEqual([sent.order.id]);
        expect(await idsOf("?courier=Pathao")).toEqual([sent.order.id]);
        expect(await idsOf("?courier=redx")).toEqual([]);
        expect(await idsOf("?courier=none")).toEqual([waiting.order.id]);
        // With the other filters, and in the export.
        expect(await idsOf("?courier=pathao&tab=shipped")).toEqual([sent.order.id]);
        expect(await idsOf("?courier=pathao&delivery=outside_dhaka")).toEqual([]);
        const csv = await api.get("/admin/order-queue/export?courier=pathao", {
          headers: accounts.headers,
          ...ok,
        });
        expect(csv.status).toBe(200);
        expect(String(csv.data).trimEnd().split("\r\n")).toHaveLength(2);

        // Validation and permission.
        expect((await queue("?courier=")).status).toBe(400);
        expect((await queue(`?courier=${"x".repeat(101)}`)).status).toBe(400);
        expect((await queue("?courier=pathao", writer.headers)).status).toBe(403);
      });
    });
  },
});
