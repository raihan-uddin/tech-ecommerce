import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { completeOrderWorkflow } from "@medusajs/medusa/core-flows";
import { resetBuilderCache } from "../../src/lib/builder";
import { countUnitsSold } from "../../src/lib/builder/units-sold";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { seedBuilderCatalogue } from "../helpers/builder";
import { placeOrder } from "../helpers/checkout";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// "N sold" on the builder's Best value camera (#1439): units sold per variant, counted in the
// database from real orders (placed through the Store API, delivered by staff), and the cameras
// step showing the count from 10 units up. The builder is switched on like builder-routes.spec.
jest.mock("../../src/lib/client", () => {
  const actual = jest.requireActual("../../src/lib/client");
  const [first] = jest.requireActual("../helpers/clients").loadAllClients();
  return {
    ...actual,
    loadClient: async (id?: string) => {
      const c = await actual.loadClient(id || first.id);
      return { ...c, features: { ...c.features, packageBuilder: true, installation: true } };
    },
  };
});

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
const DAY_MS = 24 * 60 * 60 * 1000;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("builder units sold (#1439)", () => {
      let store: Record<string, string>;
      let variant: Record<string, string>;
      let owner: Awaited<ReturnType<typeof staffUser>>;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        store = { "x-publishable-api-key": seeded.publishableKey };
        owner = await staffUser(container, "owner");
        variant = await seedBuilderCatalogue(container, seeded.salesChannelId);
      });

      const sql = (query: string, bindings: (string | Date)[]) =>
        getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION).raw(query, bindings);

      /** A guest orders `quantity` of the variant; with `deliver`, staff pack, ship and deliver. */
      async function order(variantId: string, quantity: number, deliver = true) {
        const { order } = await placeOrder(api, getContainer(), {
          option: DELIVERY_DHAKA,
          provider: COD_PROVIDER,
          variantId,
          quantity,
        });
        if (!deliver) return order.id;
        const admin = { headers: owner.headers, ...ok };
        const { data } = await api.get(`/admin/orders/${order.id}`, admin);
        const items = data.order.items.map((i: { id: string; quantity: number }) => ({
          id: i.id,
          quantity: Number(i.quantity),
        }));
        const packed = await api.post(`/admin/orders/${order.id}/fulfillments`, { items }, admin);
        expect(packed.status).toBe(200);
        const { data: rows } = await getContainer()
          .resolve("query")
          .graph({ entity: "order", fields: ["fulfillments.id"], filters: { id: order.id } });
        const fulfillmentId = (rows[0] as { fulfillments: { id: string }[] }).fulfillments[0]!.id;
        const shipped = await api.post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/shipments`,
          {
            items,
            labels: [{ tracking_number: "T10001", tracking_url: "", label_url: "" }],
            additional_data: { courier: "pathao" },
          },
          admin,
        );
        expect(shipped.status).toBe(200);
        const delivered = await api.post(
          `/admin/orders/${order.id}/fulfillments/${fulfillmentId}/mark-as-delivered`,
          {},
          admin,
        );
        expect(delivered.status).toBe(200);
        return order.id;
      }

      /** The order's line of the variant (the current version's item row). */
      const lineOf = async (orderId: string) => {
        const { rows } = await sql(
          `select li.id from order_line_item li join order_item oi on oi.item_id = li.id
            where oi.order_id = ? and li.variant_id = ?`,
          [orderId, variant.cam],
        );
        return (rows as { id: string }[])[0]!.id;
      };

      const camerasStep = async () => {
        resetBuilderCache();
        const q = encodeURIComponent(
          JSON.stringify({ place: "home", cameras: { indoor: 2, outdoor: 0 } }),
        );
        const res = await api.get(`/store/builder/cctv/options/cameras?answers=${q}`, {
          headers: store,
          ...ok,
        });
        expect(res.status).toBe(200);
        return res.data.options as { variant_id: string; units_sold?: number | null }[];
      };

      it("counts delivered units in the window; not placed-only, cancelled, old, fee or returned ones", async () => {
        const container = getContainer();
        await order(variant.cam!, 4); // delivered: 4
        await order(variant.cam!, 3, false); // placed, not delivered: 0
        const cancelled = await order(variant.cam!, 5, false);
        const res = await api.post(
          `/admin/orders/${cancelled}/cancel`,
          {},
          { headers: owner.headers, ...ok },
        );
        expect(res.status).toBe(200);
        // Completed by staff without a delivery mark: every unit counts.
        const completed = await order(variant.cam!, 2, false);
        await completeOrderWorkflow(container).run({ input: { orderIds: [completed] } });
        // Delivered, then 1 of 3 returned and received: 2.
        const returned = await order(variant.cam!, 3);
        await sql(`update order_item set return_received_quantity = 1 where order_id = ?`, [
          returned,
        ]);
        // A package (builder) line is an ordinary line: it counts.
        const pkg = await order(variant.cam!, 1);
        await sql(`update order_line_item set metadata = ? where id = ?`, [
          JSON.stringify({ package: { id: "pkg_0123456789abcdef", role: "camera" } }),
          await lineOf(pkg),
        ]);
        // A line marked as the online-payment fee never counts.
        const fee = await order(variant.cam!, 6);
        await sql(`update order_line_item set metadata = ? where id = ?`, [
          JSON.stringify({ payment_fee: { code: "bkash", percent: 1.5 } }),
          await lineOf(fee),
        ]);
        // Placed 91 days ago: outside the window; 89 days ago: inside.
        const old = await order(variant.cam!, 7);
        const recent = await order(variant.cam!, 1);
        const now = new Date();
        await sql(`update "order" set created_at = ? where id = ?`, [
          new Date(now.getTime() - 91 * DAY_MS),
          old,
        ]);
        await sql(`update "order" set created_at = ? where id = ?`, [
          new Date(now.getTime() - 89 * DAY_MS),
          recent,
        ]);

        const units = await countUnitsSold(container, 90, now);
        // 4 delivered + 2 completed + 2 kept after the return + 1 package + 1 recent.
        expect(units.get(variant.cam!)).toBe(10);
        // Nothing for variants nobody bought, and no other data than variant ids and units.
        expect(units.has(variant.xvr!)).toBe(false);
        for (const [k, v] of units) {
          expect(k).toMatch(/^variant_/);
          expect(typeof v).toBe("number");
        }
      });

      it("cameras step: hidden below 10 units, shown from 10", async () => {
        await order(variant.cam!, 9);
        let cam = (await camerasStep()).find((o) => o.variant_id === variant.cam);
        expect(cam?.units_sold).toBeNull();

        await order(variant.cam!, 1);
        cam = (await camerasStep()).find((o) => o.variant_id === variant.cam);
        expect(cam?.units_sold).toBe(10);
        // Only the cameras step carries it.
        const q = encodeURIComponent(
          JSON.stringify({ place: "home", cameras: { indoor: 2, outdoor: 0 } }),
        );
        const rec = await api.get(`/store/builder/cctv/options/recorder?answers=${q}`, {
          headers: store,
          ...ok,
        });
        expect(JSON.stringify(rec.data)).not.toMatch(/units_sold/);
      });
    });
  },
});
