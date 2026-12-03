import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { CSV_HEADER, type QueueRow } from "../../src/lib/order-queue";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  COD_PROVIDER,
  DELIVERY_DHAKA,
  DELIVERY_OUTSIDE,
  SHOWROOM_PROVIDER,
  STORE_PICKUP,
} from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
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
        const audit = await container
          .resolve<{ listAuditEntries(f: object): Promise<{ entity_id: string | null }[]> }>(
            AUDIT_LOG_MODULE,
          )
          .listAuditEntries({ entity_id: rows.map((r) => r.id) });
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
      });
    });
  },
});
