import { readFileSync } from "node:fs";
import path from "node:path";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, generateJwtToken, Modules } from "@medusajs/framework/utils";
import {
  createStockLocationsWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
  listShippingOptionsForOrderWorkflow,
} from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER } from "../../src/lib/seed-store";
import { seedSettings } from "../../src/lib/settings/seed-settings";
import { replaceSettingValue } from "../../src/lib/shop-setting-value";
import { forgetSystemStatus } from "../../src/lib/system-status";
import strandedLinksRepair from "../../src/scripts/stranded-links-repair";
import { waitForAuditEntries } from "../helpers/audit";
import { loadAllClients } from "../helpers/clients";
import { gatewayCart } from "../helpers/gateway-cart";
import { staffUser } from "../helpers/staff";

// Issue 2027: a stock location that is still in use can't be deleted; one that is not is taken off
// the sales channels first, so checkout works all the time. A link to something deleted breaks
// nothing (patches/@medusajs__core-flows@…), is named in System status and can be removed.

/* eslint-disable @typescript-eslint/no-explicit-any */
jest.setTimeout(300 * 1000);

const any = { validateStatus: () => true };

medusaIntegrationTestRunner({
  testSuite: ({ api, getContainer }) => {
    describe("deleting a stock location (#2027)", () => {
      let container: ReturnType<typeof getContainer>;
      let cart: Awaited<ReturnType<typeof gatewayCart>>;
      let owner: Record<string, string>;
      let store: Record<string, string>;
      let channel: string;
      let main: string;

      const sql = async (query: string, bindings: unknown[] = []) =>
        (
          await (container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as any).raw(
            query,
            bindings,
          )
        ).rows as Record<string, any>[];

      beforeEach(async () => {
        container = getContainer();
        cart = await gatewayCart(api, container);
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        const [key] = await sql(`select token from api_key where type = 'publishable' limit 1`);
        store = { "x-publishable-api-key": key!.token };
        const [link] = await sql(
          `select l.sales_channel_id, l.stock_location_id from sales_channel_stock_location l
             join location_fulfillment_set f on f.stock_location_id = l.stock_location_id limit 1`,
        );
        channel = link!.sales_channel_id;
        main = link!.stock_location_id;
      });

      const options = () =>
        api.get(`/store/shipping-options?cart_id=${cart.cartId}`, { ...any, headers: store });
      const remove = (id: string, headers: object = owner) =>
        api.delete(`/admin/stock-locations/${id}`, { ...any, headers });
      /** A location the shop sells from, beside the main one. */
      const branch = async (name = "Banani") => {
        const { result } = await createStockLocationsWorkflow(container).run({
          input: { locations: [{ name }] },
        });
        await linkSalesChannelsToStockLocationWorkflow(container).run({
          input: { id: result[0]!.id, add: [channel] },
        });
        return result[0]!.id;
      };
      const sells = async (id: string) =>
        (
          await sql(
            `select 1 from sales_channel_stock_location
              where stock_location_id = ? and deleted_at is null`,
            [id],
          )
        ).length === 1;
      const exists = async (id: string) =>
        (await sql(`select 1 from stock_location where id = ? and deleted_at is null`, [id]))
          .length === 1;
      const order = async () => {
        await cart.startPayment(COD_PROVIDER);
        return (await cart.complete()).order!.id as string;
      };

      it("each thing that still needs it is named with what to do first, and nothing changes", async () => {
        const id = await branch();
        const orderId = await order();
        const inventory = container.resolve(Modules.INVENTORY);
        const [item] = await inventory.createInventoryItems([{ sku: "CAM" }]);
        const uses: [string, string, () => Promise<unknown>, () => Promise<unknown>][] = [
          [
            "Products with stock: 1 (",
            "স্টক আছে এমন পণ্য: 1টি (",
            () =>
              inventory.createInventoryLevels([
                { inventory_item_id: item!.id, location_id: id, stocked_quantity: 5 },
              ]),
            () =>
              inventory.updateInventoryLevels([
                { inventory_item_id: item!.id, location_id: id, stocked_quantity: 0 },
              ]),
          ],
          [
            "Reservations: 1 (",
            "রিজার্ভেশন: 1টি (",
            () =>
              sql(
                `insert into reservation_item (id, inventory_item_id, location_id, quantity, raw_quantity)
                 values ('resitem_t', ?, ?, 1, '{"value":"1","precision":20}')`,
                [item!.id, id],
              ),
            () => sql(`delete from reservation_item where id = 'resitem_t'`),
          ],
          [
            "Packed parcels: 1 (",
            "প্যাক করা পার্সেল: 1টি (",
            () =>
              sql(
                `insert into fulfillment (id, location_id, packed_at) values ('ful_t', ?, now())`,
                [id],
              ),
            () => sql(`update fulfillment set shipped_at = now() where id = 'ful_t'`),
          ],
          [
            "Open returns: 1 (",
            "চলমান রিটার্ন: 1টি (",
            () =>
              sql(
                `insert into "return" (id, order_id, order_version, status, location_id)
                 values ('return_t', ?, 1, 'requested', ?)`,
                [orderId, id],
              ),
            () => sql(`update "return" set status = 'received' where id = 'return_t'`),
          ],
          // The next catalogue import needs one.
          [
            "It is the default location: ",
            "এটি ডিফল্ট লোকেশন: ",
            () => sql(`update store set default_location_id = ?`, [id]),
            () => sql(`update store set default_location_id = ?`, [main]),
          ],
        ];
        for (const [en, bn, start, end] of uses) {
          await start();
          const res = await remove(id);
          expect([en, res.status, res.data.code]).toEqual([en, 409, "location_in_use"]);
          const [english, bangla] = res.data.message.split(" / ");
          expect(english).toContain(`“Banani” was not deleted: it is still in use. ${en}`);
          expect(bangla).toContain(`“Banani” মোছা হয়নি: এটি এখনো ব্যবহার হচ্ছে। ${bn}`);
          expect([await exists(id), await sells(id)]).toEqual([true, true]);
          await end();
        }
        expect((await remove(id)).data).toEqual({ id, object: "stock_location", deleted: true });
        expect([await exists(id), await sells(id)]).toEqual([false, false]);
        expect((await options()).status).toBe(200);
      });

      it("a customer's own return request that staff have not answered yet keeps its location", async () => {
        await seedSettings(container, loadAllClients()[0]!);
        const [row] = await sql(`select id, value from shop_setting where key = 'business'`);
        await replaceSettingValue(container, row!.id, {
          ...row!.value,
          support: { ...row!.value.support, return_period_days: 7 },
        });

        // Their order, packed at the branch, sent and delivered.
        const id = await branch();
        const orderId = await order();
        const customer = await container
          .resolve(Modules.CUSTOMER)
          .createCustomers({ email: "return@example.test" });
        const orders = container.resolve(Modules.ORDER);
        await orders.updateOrders(orderId, { customer_id: customer.id });
        const { items: lines } = await orders.retrieveOrder(orderId, { relations: ["items"] });
        const items = [{ id: lines![0]!.id, quantity: 1 }];
        const staff = async (path: string, body: object = {}) => {
          const res = await api.post(`/admin/${path}`, body, { ...any, headers: owner });
          expect([path, res.status, res.data.message]).toEqual([path, 200, undefined]);
        };
        await staff(`orders/${orderId}/fulfillments`, { items, location_id: id });
        const [parcel] = await sql(
          `select fulfillment_id as id from order_fulfillment where order_id = ?`,
          [orderId],
        );
        const at = `orders/${orderId}/fulfillments/${parcel!.id}`;
        await staff(`${at}/shipments`, {
          items,
          labels: [{ tracking_number: "TEST-10001", tracking_url: "", label_url: "" }],
        });
        await staff(`${at}/mark-as-delivered`);

        const { jwtSecret } = container.resolve(ContainerRegistrationKeys.CONFIG_MODULE)
          .projectConfig.http as { jwtSecret: string };
        const token = generateJwtToken(
          {
            actor_id: customer.id,
            actor_type: "customer",
            auth_identity_id: "",
            app_metadata: { customer_id: customer.id },
          },
          { secret: jwtSecret, expiresIn: "1h" },
        );
        const [reason] = await orders.listReturnReasons({ value: "dead_on_arrival" });
        const asked = await api.post(
          `/store/orders/${orderId}/return-request`,
          { items, reason_id: reason!.id },
          { ...any, headers: { ...store, authorization: `Bearer ${token}` } },
        );
        expect([asked.status, asked.data.return?.status]).toEqual([200, "open"]);

        const res = await remove(id);
        expect([res.status, res.data.code]).toEqual([409, "location_in_use"]);
        expect(res.data.message).toContain("Open returns: 1 (");
        expect([await exists(id), await sells(id)]).toEqual([true, true]);

        // Staff cancel the request: nothing needs the location any more.
        const cancelled = await api.delete(`/admin/returns/${asked.data.return.id}/request`, {
          ...any,
          headers: owner,
        });
        expect(cancelled.status).toBe(200);
        expect((await remove(id)).status).toBe(200);
      });

      it("the location with the delivery options, and the only one that sells, stays", async () => {
        const before = (await options()).data.shipping_options.length;
        const res = await remove(main);
        expect(res.status).toBe(409);
        expect(res.data.message).toMatch(/Delivery, pickup and return options: \d+ \(/);
        expect((await options()).data.shipping_options).toHaveLength(before);

        // Two that sell, both empty, deleted at the same time: one stays.
        const pair = [await branch("Uttara"), await branch("Mirpur")];
        await sql(
          `update sales_channel_stock_location set deleted_at = now()
            where not stock_location_id = any(?)`,
          [pair],
        );
        const both = await Promise.all(pair.map((id) => remove(id)));
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(both.find((r) => r.status === 409)!.data.message).toContain(
          "The shop sells only from here",
        );
      });

      it("delivery options are asked for while locations are deleted: always answered", async () => {
        const seen: number[] = [];
        for (let i = 0; i < 8; i++) {
          const id = await branch(`Branch ${i}`);
          let on = true;
          const asking = Promise.all(
            [0, 1, 2].map(async () => {
              while (on) seen.push((await options()).status);
            }),
          );
          expect((await remove(id)).status).toBe(200);
          on = false;
          await asking;
        }
        expect(seen.length).toBeGreaterThan(8);
        expect(seen.filter((s) => s !== 200)).toEqual([]);
      });

      it("a delete that fails: the shop still sells from it, and the next one works", async () => {
        const id = await branch();
        await sql(
          `create or replace function test_refuse() returns trigger language plpgsql
             as $$ begin raise exception 'database gone'; end $$`,
        );
        await sql(
          `create trigger test_refuse before update on stock_location
             for each row execute function test_refuse()`,
        );
        try {
          expect((await remove(id)).status).toBe(500);
        } finally {
          await sql(`drop trigger test_refuse on stock_location`);
        }
        expect([await exists(id), await sells(id)]).toEqual([true, true]);
        expect((await remove(id)).status).toBe(200);
        expect([await exists(id), await sells(id)]).toEqual([false, false]);
      });

      it("who may delete stays the same, and the delete is in the log once", async () => {
        const id = await branch();
        const { headers } = await staffUser(container, "warehouse_stock");
        expect((await remove(id, headers)).status).toBe(403);
        expect(await exists(id)).toBe(true);
        expect((await remove(id)).status).toBe(200);
        expect((await remove("sloc_unknown")).status).toBe(200); // as Medusa answers
        expect(await waitForAuditEntries(container, { entity_id: id })).toHaveLength(1);
      });

      it("a link to something deleted: checkout works, System status names it, one command removes it", async () => {
        const before = (await options()).data.shipping_options.length;
        // Medusa's first step, and then the server stops.
        const gone = await branch("Gulshan");
        await container.resolve(Modules.STOCK_LOCATION).softDeleteStockLocations([gone]);
        const fulfillment = container.resolve(Modules.FULFILLMENT);
        const [pickup] = await fulfillment.createFulfillmentSets([
          { name: "Gulshan pickup", type: "pickup" },
        ]);
        await container.resolve(ContainerRegistrationKeys.LINK).create({
          [Modules.STOCK_LOCATION]: { stock_location_id: main },
          [Modules.FULFILLMENT]: { fulfillment_set_id: pickup!.id },
        });
        await fulfillment.softDeleteFulfillmentSets([pickup!.id]);

        const now = await options();
        expect([now.status, now.data.shipping_options?.length]).toEqual([200, before]);
        const chosen = await api.post(
          `/store/carts/${cart.cartId}/shipping-methods`,
          { option_id: now.data.shipping_options[0].id },
          { ...any, headers: store },
        );
        expect(chosen.status).toBe(200);
        const { result } = await listShippingOptionsForOrderWorkflow(container).run({
          input: { order_id: await order() },
        });
        expect(result.length).toBeGreaterThan(0);

        const status = async () => {
          forgetSystemStatus();
          return (await api.get("/admin/system-status", { headers: owner })).data
            .deleted_locations_linked;
        };
        expect(await status()).toEqual(["Gulshan"]);
        const runbook = readFileSync(
          path.join(__dirname, "../../../../docs/runbooks/deleted-locations.md"),
          "utf8",
        );
        const query = /```sql\n(.+?)```/s.exec(runbook)![1]!;
        expect((await sql(query)).map((r) => [r.deleted, r.name])).toEqual([
          ["location", "Gulshan"],
          ["delivery or pickup", "Gulshan pickup"],
        ]);

        const links = () =>
          sql(`select id from sales_channel_stock_location where deleted_at is null
               union all select id from location_fulfillment_set where deleted_at is null`);
        const all = (await links()).length;
        await strandedLinksRepair({ container, args: [] });
        expect(await links()).toHaveLength(all);
        for (let i = 0; i < 2; i++) {
          await strandedLinksRepair({ container, args: ["apply"] });
          expect(await links()).toHaveLength(all - 2);
        }
        expect(await sql(query)).toEqual([]);
        expect(await status()).toEqual([]);
        expect(await sells(main)).toBe(true);
      });
    });
  },
});
