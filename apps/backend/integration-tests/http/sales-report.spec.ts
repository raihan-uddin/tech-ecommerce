import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { QueueRow } from "../../src/lib/order-queue";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import type { SalesReport } from "../../src/lib/sales-report";
import { COD_PROVIDER, DELIVERY_DHAKA } from "../../src/lib/seed-store";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const ok = { validateStatus: () => true };

/** Today in Dhaka, as the report and the queue count days. */
const today = () => new Date(Date.now() + 6 * 3600_000).toISOString().slice(0, 10);

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("sales report (issue 452)", () => {
      beforeEach(async () => {
        await seedRoles(getContainer());
      });

      it("Owner, Manager and Accounts only; figures match the order queue; a bad period is refused", async () => {
        const container = getContainer();
        const first = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          quantity: 2,
        });
        const second = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const cancelled = await placeOrder(api, container, {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
        });
        const owner = await staffUser(container, "owner");
        const manager = await staffUser(container, "manager");
        const day = today();
        const cancel = await api.post(
          `/admin/orders/${cancelled.order.id}/cancel`,
          {},
          { headers: owner.headers, ...ok },
        );
        expect(cancel.status).toBe(200);

        const report = (headers: object, query = `?from=${day}&to=${day}`) =>
          api.get(`/admin/insights/sales${query}`, { headers, ...ok }) as Promise<{
            status: number;
            data: SalesReport & { message?: string };
          }>;

        // Owner, Manager and Accounts (owner 2 Jan 2027): every other default role is refused.
        for (const role of [
          "order_manager",
          "sales_showroom",
          "warehouse_stock",
          "content_seo",
          "writer",
          "support_readonly",
        ]) {
          const staff = await staffUser(container, role);
          expect((await report(staff.headers)).status).toBe(403);
        }
        expect((await report(owner.headers)).status).toBe(200);
        const accounts = await staffUser(container, "accounts");
        expect((await report(accounts.headers)).status).toBe(200);
        const { status, data } = await report(manager.headers);
        expect(status).toBe(200);

        // The same totals the order queue shows for these orders; the cancelled one is left out.
        const queue = await api.get(`/admin/order-queue?from=${day}&to=${day}`, {
          headers: owner.headers,
        });
        const rows = queue.data.orders as QueueRow[];
        const live = rows.filter((r) => r.status !== "cancelled");
        const revenue = live.reduce((sum, r) => sum + r.total, 0);
        expect(live.map((r) => r.id).sort()).toEqual([first.order.id, second.order.id].sort());
        expect(data.current).toEqual({
          orders: 2,
          revenue,
          average: Math.round((revenue / 2) * 100) / 100,
        });
        expect(data.by_status).toEqual({
          ...queue.data.counts,
          all: undefined,
          to_send: undefined,
        });
        expect(data.by_status.cancelled).toBe(1);
        expect(data.before).toEqual({ orders: 0, revenue: 0, average: 0 });
        expect(data.previous).toEqual({ from: expect.any(String), to: expect.any(String) });

        // Each order has its own test product: two units of the first, one of the second.
        expect(data.top_products.map((p) => p.units).sort()).toEqual([1, 2]);
        expect(data.top_products.reduce((s, p) => s + p.units, 0)).toBe(3);
        expect(data.top_brands).toEqual([
          {
            id: null,
            name: null,
            units: 3,
            revenue: data.top_products.reduce((s, p) => s + p.revenue, 0),
          },
        ]);

        // A bad or too long period is refused with a reason.
        expect((await report(owner.headers, "?from=yesterday")).status).toBe(400);
        expect((await report(owner.headers, "?from=2020-01-01&to=2026-12-31")).status).toBe(400);
      });
    });
  },
});
