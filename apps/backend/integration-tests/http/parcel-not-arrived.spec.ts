import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import {
  FAKE_COURIER,
  FAKE_VALUES,
  installFakeCourier,
} from "../../src/lib/courier-api/__tests__/fake-connector";
import {
  activeProvider,
  refreshStatus,
  syncCourierStatuses,
} from "../../src/lib/courier-api/booking";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import type { inStockTransaction } from "../../src/lib/stock-transaction";
import { CONNECTORS } from "../../src/modules/integrations/catalog";
import { prepareValues } from "../../src/modules/integrations/service";
import { updateConnectorWorkflow } from "../../src/workflows/integrations/update-connector";
import { loadAllClients } from "../helpers/clients";
import { placeOrder } from "../helpers/checkout";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

/** Cuts the database connection after this many statements: the server stopped there. */
let mockCutAfter = 0;
jest.mock("../../src/lib/stock-transaction", () => {
  const actual = jest.requireActual("../../src/lib/stock-transaction");
  return {
    ...actual,
    inStockTransaction: ((container, work) =>
      actual.inStockTransaction(container, (trx: Trx) => {
        let count = 0;
        return work({
          raw: async (sql, bindings) => {
            const answer = await trx.raw(sql, bindings);
            if (mockCutAfter && ++count === mockCutAfter) {
              const { rows } = await trx.raw("select pg_backend_pid() as pid", []);
              const pg = container.resolve("__pg_connection__") as unknown as Trx;
              const pid = rows[0]!.pid;
              await pg.raw("select pg_terminate_backend(?)", [pid]);
              for (let gone = false; !gone;) {
                await new Promise((resolve) => setTimeout(resolve, 50));
                gone = !(await pg.raw("select 1 from pg_stat_activity where pid = ?", [pid])).rows
                  .length;
              }
              throw new Error("the server stopped");
            }
            return answer;
          },
        });
      })) as typeof inStockTransaction,
  };
});

type Trx = Parameters<Parameters<typeof inStockTransaction>[1]>[0];
const [client] = loadAllClients();

// A parcel that was sent and never delivered (issue 1965): it came back, or it is lost.
/* eslint-disable @typescript-eslint/no-explicit-any */
medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("POST /admin/orders/:id/fulfillments/:fulfillment_id/not-arrived", () => {
      let c: MedusaContainer;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      let here: string;
      let variantId: string;
      let otherVariantId: string;
      let itemId: string;

      beforeEach(async () => {
        c = getContainer();
        await seedRoles(c);
        owner = await staffUser(c, "owner");
        const seeded = await seedStore(c, client!);
        here = seeded.locationIds[0]!;
        const { result } = await createProductsWorkflow(c).run({
          input: {
            products: [
              {
                title: "Alpha camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default", "Night"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "BACK-A",
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 5000 }],
                  },
                  {
                    title: "Night",
                    sku: "BACK-B",
                    options: { Default: "Night" },
                    manage_inventory: false,
                    prices: [{ currency_code: "bdt", amount: 3000 }],
                  },
                ],
              },
            ],
          },
        });
        const variants = result[0]!.variants;
        variantId = variants.find((v) => v.sku === "BACK-A")!.id;
        otherVariantId = variants.find((v) => v.sku === "BACK-B")!.id;
        const inventory = c.resolve(Modules.INVENTORY);
        itemId = (await inventory.listInventoryItems({ sku: "BACK-A" }))[0]!.id;
        await inventory.createInventoryLevels([
          { inventory_item_id: itemId, location_id: here, stocked_quantity: 10 },
        ]);
      });
      afterEach(async () => {
        mockCutAfter = 0;
        // Medusa's two copies of every number agree, and the activity log's chain is whole.
        const { rows } = await pg().raw(
          `select id from inventory_level
            where (raw_stocked_quantity ->> 'value')::numeric is distinct from stocked_quantity
               or (raw_reserved_quantity ->> 'value')::numeric is distinct from reserved_quantity
           union all select id from order_item
            where (raw_fulfilled_quantity ->> 'value')::numeric is distinct from fulfilled_quantity
               or (raw_shipped_quantity ->> 'value')::numeric is distinct from shipped_quantity
           union all select id from reservation_item
            where (raw_quantity ->> 'value')::numeric is distinct from quantity`,
          [],
        );
        expect(rows).toEqual([]);
        expect((await pg().raw(`select * from audit_entry_verify_chain()`, [])).rows).toEqual([]);
      });

      const pg = () => c.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Trx;
      const as = (who = owner) => ({ headers: who.headers, validateStatus: () => true });
      const post = async (path: string, body: object = {}, who = owner): Promise<any> =>
        api.post(path, body, as(who));
      const get = async (path: string): Promise<any> => (await api.get(path, as())).data;
      const notArrived = (id: string, f: string, body: object, who = owner) =>
        post(`/admin/orders/${id}/fulfillments/${f}/not-arrived`, body, who);
      const BACK = { result: "came_back", sellable: true };
      const BROKEN = { result: "came_back", sellable: false, note: "Lens is broken" };
      const LOST = { result: "lost", note: "The courier could not find it" };

      const order = async (id: string) =>
        (
          await c.resolve(ContainerRegistrationKeys.QUERY).graph({
            entity: "order",
            fields: ["id", "status", "metadata", "items.id", "items.detail.*", "fulfillments.*"],
            filters: { id },
          })
        ).data[0] as any;
      const place = async (quantity: number) =>
        (
          await placeOrder(api as any, c, {
            option: DELIVERY_DHAKA,
            provider: COD_PROVIDER,
            quantity,
            variantId,
          })
        ).order.id as string;
      const pack = async (id: string, quantity: number) => {
        const o = await order(id);
        const known = o.fulfillments.map((f: any) => f.id);
        return {
          answer: await post(`/admin/orders/${id}/fulfillments`, {
            items: [{ id: o.items[0].id, quantity }],
          }),
          id: (await order(id)).fulfillments.find((f: any) => !known.includes(f.id))?.id as string,
        };
      };
      const ship = async (id: string, f: string, quantity: number) => {
        const { status } = await post(`/admin/orders/${id}/fulfillments/${f}/shipments`, {
          items: [{ id: (await order(id)).items[0].id, quantity }],
          labels: [{ tracking_number: "TRACK-001", tracking_url: "", label_url: "" }],
          additional_data: { courier: "Pathao" },
        });
        expect(status).toBe(200);
      };
      /** An order of `all` with a parcel of `quantity` on its way. */
      const sent = async (quantity: number, all = quantity) => {
        const id = await place(all);
        const { id: f } = await pack(id, quantity);
        await ship(id, f, quantity);
        return { id, f };
      };
      const state = async (id: string) => {
        const inventory = c.resolve(Modules.INVENTORY);
        const levels = await inventory.listInventoryLevels({ inventory_item_id: itemId });
        const { rows } = await pg().raw(
          `select oi.fulfilled_quantity as packed, oi.shipped_quantity as shipped from order_item oi
             join "order" o on o.id = oi.order_id and o.version = oi.version where o.id = ?`,
          [id],
        );
        return {
          stock: levels.reduce((n, l) => n + Number(l.stocked_quantity), 0),
          reserved: levels.reduce((n, l) => n + Number(l.reserved_quantity), 0),
          packed: Number(rows[0]!.packed),
          shipped: Number(rows[0]!.shipped),
        };
      };
      const entries = async (action: string) =>
        (
          await pg().raw(
            "select actor_user_id, entity_id, after from audit_entry where action = ?",
            [action],
          )
        ).rows as any[];
      const track = async (id: string) =>
        (
          await api.post(
            "/store/orders/lookup",
            {
              display_id: (await get(`/admin/orders/${id}`)).order.display_id,
              phone: "01700000000",
            },
            { headers: storeHeaders(), validateStatus: () => true },
          )
        ).data.order as any;
      let storeKey = "";
      const storeHeaders = () => ({ "x-publishable-api-key": storeKey });
      beforeEach(async () => {
        const [k] = await c.resolve(Modules.API_KEY).listApiKeys({ type: "publishable" });
        storeKey = k!.token;
      });

      it("came back: the goods are on sale and reserved, no cash is out, and it can be sent again", async () => {
        const { id, f } = await sent(2);
        await post(`/admin/orders/${id}/tracking`, { out_for_delivery: true, eta: "2999-01-01" });
        expect(await state(id)).toEqual({ stock: 8, reserved: 0, packed: 2, shipped: 2 });
        expect((await get("/admin/shipments")).cod.total).toBeGreaterThan(0);

        const answer = await notArrived(id, f, BACK);
        expect([answer.status, answer.data]).toEqual([
          200,
          { parcel: { result: "came_back", location_id: here } },
        ]);
        expect(await state(id)).toEqual({ stock: 10, reserved: 2, packed: 0, shipped: 0 });
        const [entry] = await entries("order.parcel_came_back");
        expect(entry).toMatchObject({
          actor_user_id: owner.user.id,
          entity_id: id,
          after: {
            fulfillment_id: f,
            sellable: true,
            note: null,
            location_id: here,
            products: [{ sku: "BACK-A", units: 2, back_in_stock: 2 }],
          },
        });

        const shipments = await get("/admin/shipments");
        expect(shipments.cod).toMatchObject({ total: 0, unsure: 0, own: { total: 0 } });
        expect(shipments.shipments).toMatchObject([
          { id: f, group: "returning", not_arrived: "came_back", cod_amount: 0, bookable: false },
        ]);
        const cash = await get(`/admin/orders/${id}/parcel-cash`);
        expect(cash).toEqual({ parcels: [], uncollected: 0 });
        const seen = await track(id);
        expect(seen).toMatchObject({
          status: "placed",
          parcel_did_not_arrive: true,
          shipments: [],
          out_for_delivery_at: null,
          eta: null,
          can_cancel: false,
          cancel: null,
        });

        // Back in the order queue, ready to pack; the next parcel takes the whole cash.
        const queued = async () =>
          (await get("/admin/order-queue")).orders.find((r: any) => r.id === id);
        expect(await queued()).toMatchObject({
          status: "new",
          stock_short: false,
          to_pack: [{ quantity: 2 }],
        });
        const again = await pack(id, 2);
        expect(again.answer.status).toBe(200);
        const [label] = (await get(`/admin/orders/${id}/parcel-cash`)).parcels;
        expect(label.cod_amount).toBeGreaterThan(0);
        expect((await track(id)).parcel_did_not_arrive).toBe(false);
        await ship(id, again.id, 2);
        expect(await track(id)).toMatchObject({ status: "shipped", parcel_did_not_arrive: false });
        expect((await notArrived(id, again.id, BACK)).status).toBe(200);
        expect(await state(id)).toEqual({ stock: 10, reserved: 2, packed: 0, shipped: 0 });
      });

      it("a second click, and a delivered parcel: refused, nothing moves twice", async () => {
        const { id, f } = await sent(2, 3);
        const answers = await Promise.all([notArrived(id, f, BACK), notArrived(id, f, BACK)]);
        expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
        expect(await state(id)).toEqual({ stock: 10, reserved: 3, packed: 0, shipped: 0 });
        expect(await entries("order.parcel_came_back")).toHaveLength(1);

        const one = await pack(id, 1);
        await ship(id, one.id, 1);
        await post(`/admin/orders/${id}/fulfillments/${one.id}/mark-as-delivered`);
        const refused = await notArrived(id, one.id, BACK);
        expect([refused.status, refused.data.code]).toEqual([409, "not_on_its_way"]);
        const packed = await pack(id, 2);
        expect((await notArrived(id, packed.id, BACK)).data.code).toBe("not_on_its_way");
        // The delivered part stays as it is when the rest comes back.
        await ship(id, packed.id, 2);
        expect((await notArrived(id, packed.id, BACK)).status).toBe(200);
        expect(await state(id)).toEqual({ stock: 9, reserved: 2, packed: 1, shipped: 1 });
      });

      it("damaged, then lost with nothing left: the order says what is short, and can be cancelled", async () => {
        await c
          .resolve(Modules.INVENTORY)
          .updateInventoryLevels([
            { inventory_item_id: itemId, location_id: here, stocked_quantity: 3 },
          ]);
        const { id, f } = await sent(2);
        expect((await notArrived(id, f, BROKEN)).status).toBe(200);
        expect(await state(id)).toEqual({ stock: 1, reserved: 2, packed: 0, shipped: 0 });
        expect((await entries("order.parcel_came_back"))[0].after).toMatchObject({
          sellable: false,
          note: "Lens is broken",
          location_id: here,
          products: [{ sku: "BACK-A", units: 2, back_in_stock: 0 }],
        });
        const row = (await get("/admin/order-queue")).orders[0];
        expect(row).toMatchObject({ status: "new", stock_short: true });
        expect((await get(`/admin/orders/${id}/packing-locations`)).lines[0].short).toBe(1);
        const refused = await pack(id, 2);
        expect([refused.answer.status, refused.answer.data.code]).toEqual([409, "short"]);

        // One is on the shelf, but Medusa cannot pack a part of a line that is short.
        expect((await pack(id, 1)).answer.data.code).toBe("short");

        await c
          .resolve(Modules.INVENTORY)
          .updateInventoryLevels([
            { inventory_item_id: itemId, location_id: here, stocked_quantity: 2 },
          ]);
        const next = await pack(id, 2);
        expect(next.answer.status).toBe(200);
        await ship(id, next.id, 2);
        expect((await notArrived(id, next.id, LOST)).status).toBe(200);
        expect(await state(id)).toEqual({ stock: 0, reserved: 2, packed: 0, shipped: 0 });
        expect((await entries("order.parcel_lost"))[0].after.note).toBe(LOST.note);
        expect((await get("/admin/shipments")).shipments).toMatchObject([
          { not_arrived: "lost", group: "returning" },
          { not_arrived: "came_back", group: "returning" },
        ]);

        expect((await post(`/admin/orders/${id}/cancel`)).status).toBe(200);
        expect(await state(id)).toMatchObject({ stock: 0, reserved: 0 });
        expect((await track(id)).parcel_did_not_arrive).toBe(false);
      });

      const openCash = async (id: string) =>
        (
          (
            await c.resolve(ContainerRegistrationKeys.QUERY).graph({
              entity: "order",
              fields: ["payment_collections.payments.*"],
              filters: { id },
            })
          ).data[0] as any
        ).payment_collections
          .flatMap((x: any) => x.payments ?? [])
          .filter((p: any) => !p.canceled_at && !p.captured_at);
      const deliver = (id: string, f: string) =>
        post(`/admin/orders/${id}/fulfillments/${f}/mark-as-delivered`);

      it("the parcel with the cash is lost, one without cash was delivered: nobody paid yet", async () => {
        const { id, f } = await sent(1, 2);
        const second = await pack(id, 1);
        await ship(id, second.id, 1);
        const capture = async () => {
          const { status, data } = await post(
            `/admin/payments/${(await openCash(id))[0].id}/capture`,
          );
          return [status, data.code];
        };
        expect((await deliver(id, second.id)).status).toBe(200);
        expect(await capture()).toEqual([409, "not_delivered"]);
        expect((await notArrived(id, f, LOST)).status).toBe(200);
        expect(await capture()).toEqual([409, "not_delivered"]);
        expect((await get(`/admin/orders/${id}/parcel-cash`)).uncollected).toBe(0);

        // The next parcel brings the cash; before that the customer can pay in advance.
        const open = Number((await openCash(id))[0].amount);
        const advance = await post(`/admin/orders/${id}/advance`, { amount: 1000, open });
        expect(advance.status).toBe(200);
        const again = await pack(id, 1);
        const { parcels } = await get(`/admin/orders/${id}/parcel-cash`);
        expect(parcels.find((p: any) => p.id === again.id).cod_amount).toBe(open - 1000);
      });

      it("the total went down while it was out: the next parcel collects what is owed", async () => {
        const lowered = async () => {
          const { id, f } = await sent(1, 2);
          const before = Number((await openCash(id))[0].amount);
          await post("/admin/order-edits", { order_id: id });
          const line = (await order(id)).items[0].id;
          await post(`/admin/order-edits/${id}/items/item/${line}`, { quantity: 1 });
          expect((await post(`/admin/order-edits/${id}/confirm`)).status).toBe(200);
          const amounts = async () => (await openCash(id)).map((p: any) => Number(p.amount));
          expect(await amounts()).toEqual([before]);
          return { id, f, before, amounts };
        };
        const { id, f, before, amounts } = await lowered();
        expect((await notArrived(id, f, BACK)).status).toBe(200);
        expect(await amounts()).toEqual([before - 5000]);
        const again = await pack(id, 1);
        const { parcels } = await get(`/admin/orders/${id}/parcel-cash`);
        expect(parcels.find((p: any) => p.id === again.id).cod_amount).toBe(before - 5000);

        // The payment cannot be set: the parcel is closed all the same.
        const other = await lowered();
        const session = jest
          .spyOn(c.resolve(Modules.PAYMENT), "createPaymentSession")
          .mockRejectedValue(new Error("test failure"));
        try {
          expect((await notArrived(other.id, other.f, BACK)).status).toBe(200);
          expect(session).toHaveBeenCalled();
        } finally {
          session.mockRestore();
        }
        expect(await other.amounts()).toEqual([other.before]);
      });

      it("a lost parcel that the customer got after all: the steps of the staff guide", async () => {
        const { id, f } = await sent(2);
        expect((await notArrived(id, f, LOST)).status).toBe(200);
        expect(await state(id)).toMatchObject({ stock: 8, reserved: 2 });
        const raised = await post(`/admin/inventory-items/${itemId}/location-levels/${here}`, {
          stocked_quantity: 10,
        });
        expect(raised.status).toBe(200);
        const again = await pack(id, 2);
        expect(again.answer.status).toBe(200);
        // The same courier and tracking number a second time.
        await ship(id, again.id, 2);
        expect((await deliver(id, again.id)).status).toBe(200);
        const { orders } = await get("/admin/cod-cash");
        expect(orders).toMatchObject([{ order_id: id, tracking_number: "TRACK-001", parcels: 1 }]);
        const [{ amount }] = orders;
        expect(amount).toBeGreaterThan(10000);
        const paid = await post("/admin/cod-cash", { orders: [{ order_id: id, amount }] });
        expect(paid.data.results).toMatchObject([{ result: "recorded" }]);

        // Out of stock once, everything paid, and one parcel delivered.
        expect(await state(id)).toEqual({ stock: 8, reserved: 0, packed: 2, shipped: 2 });
        const end = await get(
          `/admin/orders/${id}?fields=payment_status,fulfillment_status,summary`,
        );
        expect(end.order).toMatchObject({
          payment_status: "captured",
          fulfillment_status: "delivered",
          summary: { pending_difference: 0 },
        });
        expect(await openCash(id)).toEqual([]);
        expect((await get("/admin/cod-cash")).orders).toEqual([]);
        const { fulfillments } = await order(id);
        expect(
          fulfillments.map((x: any) => [x.id, !!x.delivered_at, !!x.canceled_at]).sort(),
        ).toEqual(
          [
            [f, false, true],
            [again.id, true, false],
          ].sort(),
        );
        expect(await track(id)).toMatchObject({
          status: "delivered",
          parcel_did_not_arrive: false,
          shipments: [expect.anything()],
        });
      });

      it("not enough left: staff lower the quantity or take the product off, then pack the rest", async () => {
        const inStock = (stocked_quantity: number) =>
          c
            .resolve(Modules.INVENTORY)
            .updateInventoryLevels([
              { inventory_item_id: itemId, location_id: here, stocked_quantity },
            ]);
        const edit = async (id: string, change: (path: string) => Promise<any>) => {
          const started = await post("/admin/order-edits", { order_id: id });
          const changed = await change(`/admin/order-edits/${id}/items`);
          const done = await post(`/admin/order-edits/${id}/confirm`);
          expect([started.status, changed.status, done.status]).toEqual([200, 200, 200]);
        };
        const quantityOf = (line: string, quantity: number) => (path: string) =>
          post(`${path}/item/${line}`, { quantity });
        const total = async (id: string) =>
          Number((await get(`/admin/orders/${id}?fields=total`)).order.total);
        const toCollect = async (id: string, parcel: string) =>
          (await get(`/admin/orders/${id}/parcel-cash`)).parcels.find((p: any) => p.id === parcel)
            .cod_amount;

        const { id, f } = await sent(2);
        const delivery = (await total(id)) - 2 * 5000;
        await inStock(1);
        expect((await notArrived(id, f, LOST)).status).toBe(200);
        expect((await pack(id, 1)).answer.data.code).toBe("short");
        await edit(id, quantityOf((await order(id)).items[0].id, 1));
        expect(await state(id)).toEqual({ stock: 1, reserved: 1, packed: 0, shipped: 0 });
        const one = await pack(id, 1);
        expect(one.answer.status).toBe(200);
        expect(await toCollect(id, one.id)).toBe(5000 + delivery);

        // The only unit of a product is lost: it comes off the order, the other product is sent.
        await inStock(1);
        const two = await place(1);
        await edit(two, (path) =>
          post(path, { items: [{ variant_id: otherVariantId, quantity: 1 }] }),
        );
        const { items } = (await get(`/admin/orders/${two}?fields=*items`)).order;
        const line = (sku: string) => items.find((i: any) => i.variant_sku === sku).id;
        const packLine = async (item: string) => {
          const known = (await order(two)).fulfillments.map((x: any) => x.id);
          const { status } = await post(`/admin/orders/${two}/fulfillments`, {
            items: [{ id: item, quantity: 1 }],
          });
          expect(status).toBe(200);
          return (await order(two)).fulfillments.find((x: any) => !known.includes(x.id)).id;
        };
        const first = await packLine(line("BACK-A"));
        await post(`/admin/orders/${two}/fulfillments/${first}/shipments`, {
          items: [{ id: line("BACK-A"), quantity: 1 }],
          labels: [{ tracking_number: "TRACK-002", tracking_url: "", label_url: "" }],
          additional_data: { courier: "Pathao" },
        });
        expect((await notArrived(two, first, LOST)).status).toBe(200);
        expect((await get(`/admin/orders/${two}/packing-locations`)).lines).toEqual(
          expect.arrayContaining([expect.objectContaining({ id: line("BACK-A"), short: 1 })]),
        );
        await edit(two, quantityOf(line("BACK-A"), 0));
        const [level] = await c
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ inventory_item_id: itemId });
        expect([Number(level!.stocked_quantity), Number(level!.reserved_quantity)]).toEqual([0, 0]);
        expect(await total(two)).toBe(3000 + delivery);
        const rest = await packLine(line("BACK-B"));
        expect(await toCollect(two, rest)).toBe(3000 + delivery);

        // It was the only product: such an order is cancelled, before it is taken off or after.
        await inStock(1);
        const three = await sent(1);
        expect((await notArrived(three.id, three.f, LOST)).status).toBe(200);
        await edit(three.id, quantityOf((await order(three.id)).items[0].id, 0));
        expect(await total(three.id)).toBe(delivery);
        expect((await post(`/admin/orders/${three.id}/cancel`)).status).toBe(200);
        expect((await order(three.id)).status).toBe("canceled");
      });

      it("roles: packing staff say came back; lost is for the Owner and the Manager", async () => {
        const { id, f } = await sent(1);
        for (const role of [
          "order_manager",
          "warehouse_stock",
          "accounts",
          "sales_showroom",
          "developer",
        ]) {
          const who = await staffUser(c, role as never);
          expect([role, (await notArrived(id, f, LOST, who)).status]).toEqual([role, 403]);
        }
        for (const role of ["accounts", "sales_showroom"]) {
          const who = await staffUser(c, role as never);
          expect([role, (await notArrived(id, f, BACK, who)).status]).toEqual([role, 403]);
        }
        expect(await state(id)).toEqual({ stock: 9, reserved: 0, packed: 1, shipped: 1 });
        const manager = await staffUser(c, "manager");
        expect((await notArrived(id, f, LOST, manager)).status).toBe(200);
      });

      it("bodies: the reason is needed when the goods do not go back on sale", async () => {
        const { id, f } = await sent(1);
        for (const body of [
          {},
          { result: "lost" },
          { result: "lost", note: "  " },
          { result: "came_back" },
          { result: "came_back", sellable: false },
          { ...BACK, extra: 1 },
        ]) {
          expect([body, (await notArrived(id, f, body)).status]).toEqual([body, 400]);
        }
        const other = await place(1);
        expect((await notArrived(other, f, BACK)).status).toBe(404);
        expect(await state(id)).toMatchObject({ packed: 1, shipped: 1 });
      });

      it("a courier may have a parcel: refused while it still brings it or books one", async () => {
        const courier = installFakeCourier();
        try {
          const mode = async (value: string) => {
            const { settings, secrets } = prepareValues(FAKE_COURIER, CONNECTORS[FAKE_COURIER]!, {
              ...FAKE_VALUES,
              mode: value,
            });
            await updateConnectorWorkflow(c).run({
              input: {
                slug: FAKE_COURIER,
                actor: { user_id: null, role: null },
                settings,
                secrets,
              },
            });
          };
          const save = (parcel: string, metadata: object) =>
            pg().raw("update fulfillment set metadata = ?::jsonb where id = ?", [
              JSON.stringify(metadata),
              parcel,
            ]);
          const booking = (status: string, raw_status = status) => ({
            courier: "Test courier",
            cod_amount: 5080,
            courier_booking: {
              courier: FAKE_COURIER,
              consignment_id: "C1",
              tracking_number: "TRACK-001",
              status,
              raw_status,
              booked_at: "2026-01-01T00:00:00.000Z",
              status_at: "2999-01-01T00:00:00.000Z",
            },
          });
          await mode("live");
          const { id, f } = await sent(1);
          await save(f, booking("in_transit"));
          expect((await notArrived(id, f, BACK)).data.code).toBe("still_booked");
          await save(f, {
            courier_booking_pending: {
              courier: FAKE_COURIER,
              reference: "1",
              at: new Date().toISOString(),
            },
          });
          expect((await notArrived(id, f, BACK)).data.code).toBe("being_booked");

          // The courier's word that it comes back or is lost: it cannot be cancelled there any more.
          await save(f, booking("returned"));
          expect((await notArrived(id, f, BACK)).status).toBe(200);
          // Nothing is doubtful about the cash after it: the next parcel collects it.
          expect((await pack(id, 1)).answer.status).toBe(200);
          const { parcels, uncollected } = await get(`/admin/orders/${id}/parcel-cash`);
          expect(parcels[0].cod_amount).toBeGreaterThan(0);
          expect(uncollected).toBe(0);

          const lost = await sent(1);
          await save(lost.f, booking("in_transit", "Parcel lost"));
          expect((await notArrived(lost.id, lost.f, LOST)).status).toBe(200);
          // The courier's news about a closed parcel does not change the order. "Delivered" is
          // written in the order's history, once (issue 1925).
          const provider = (await activeProvider(c, FAKE_COURIER))!;
          const late = () => entries("order.parcel_delivered_late");
          const asked = () => courier.calls.filter((call) => call.startsWith("track ")).length;
          const before = await order(lost.id);
          courier.state.status = "in_transit";
          expect(await refreshStatus(c, lost.f, provider)).toBe(false);
          expect(await late()).toEqual([]);
          // A closed parcel: the job asks once a day, whatever the courier last said, also when it
          // gets no answer.
          const said = (parcel: string, hours: number, status: string, raw?: string) => {
            const { courier_booking, ...rest } = booking(status, raw);
            const status_at = new Date(Date.now() - hours * 3_600_000).toISOString();
            return save(parcel, { ...rest, courier_booking: { ...courier_booking, status_at } });
          };
          const saidLost = (hours: number) => said(lost.f, hours, "in_transit", "Parcel lost");
          const calls = asked();
          await saidLost(23);
          expect(await syncCourierStatuses(c)).toBe(0);
          expect(asked()).toBe(calls);
          await saidLost(25);
          courier.state.unknown = "Parcel lost";
          for (let run = 0; run < 2; run++) expect(await syncCourierStatuses(c)).toBe(0);
          expect(asked()).toBe(calls + 1);
          courier.state.unknown = null;
          courier.state.status = "delivered";
          await saidLost(25);
          expect(await syncCourierStatuses(c)).toBe(1);
          expect(await refreshStatus(c, lost.f, provider)).toBe(false);
          // Asked again, as if saving the status had failed: still one entry.
          await said(lost.f, 25, "in_transit");
          expect(await syncCourierStatuses(c)).toBe(1);
          expect(await late()).toMatchObject([
            {
              entity_id: lost.id,
              actor_user_id: null,
              after: {
                fulfillment_id: lost.f,
                state: "delivered",
                cod_amount: 5080,
                tracking_number: "TRACK-001",
              },
            },
          ]);
          const after = await order(lost.id);
          expect(after.fulfillments[0].delivered_at).toBeNull();
          expect(after.fulfillments[0].canceled_at).toEqual(before.fulfillments[0].canceled_at);
          expect(after.items).toEqual(before.items);

          // Coming back: asked about until the courier's last word, which is saved without an entry.
          const back = await sent(1);
          await save(back.f, booking("returning"));
          expect((await notArrived(back.id, back.f, BACK)).status).toBe(200);
          const saved = async () => (await order(back.id)).fulfillments[0].metadata.courier_booking;
          courier.state.status = "in_transit";
          const quiet = asked();
          expect(await syncCourierStatuses(c)).toBe(0);
          expect(asked()).toBe(quiet);
          await said(back.f, 25, "returning");
          expect(await syncCourierStatuses(c)).toBe(0);
          expect(asked()).toBe(quiet + 1);
          expect((await saved()).status).toBe("returning");
          for (const [status, unknown, kept] of [
            ["in_transit", "Parcel lost", { status: "returning", raw_status: "Parcel lost" }],
            ["returned", null, { status: "returned" }],
            ["cancelled", null, { status: "cancelled" }],
          ] as const) {
            await said(back.f, 25, "returning");
            Object.assign(courier.state, { status, unknown });
            expect(await syncCourierStatuses(c)).toBe(1);
            expect(await saved()).toMatchObject(kept);
            const asks = asked();
            expect(await syncCourierStatuses(c)).toBe(0);
            expect(asked()).toBe(asks);
          }
          courier.state.unknown = null;
          expect(await late()).toHaveLength(1);

          // Switched off: nobody tells us, so staff's word counts.
          const unknown = await sent(1);
          await save(unknown.f, booking("in_transit"));
          await mode("off");
          expect((await notArrived(unknown.id, unknown.f, BACK)).status).toBe(200);
        } finally {
          courier.remove();
        }
      });

      it("the parcel's location was deleted: staff choose one that exists", async () => {
        const { id, f } = await sent(2);
        const locations = c.resolve(Modules.STOCK_LOCATION);
        const now = (await locations.createStockLocations({ name: "New shop" })).id;
        await pg().raw("update stock_location set deleted_at = now() where id = ?", [here]);
        await pg().raw("update inventory_level set deleted_at = now() where location_id = ?", [
          here,
        ]);
        expect((await notArrived(id, f, BACK)).data.code).toBe("location_gone");
        expect((await notArrived(id, f, { ...LOST, location_id: here })).data.code).toBe(
          "location_unknown",
        );
        const answer = await notArrived(id, f, { ...BACK, location_id: now });
        expect(answer.data).toEqual({ parcel: { result: "came_back", location_id: now } });
        expect(await state(id)).toEqual({ stock: 2, reserved: 2, packed: 0, shipped: 0 });
        expect((await pack(id, 2)).answer.status).toBe(200);
        expect(await state(id)).toEqual({ stock: 0, reserved: 0, packed: 2, shipped: 0 });
      });

      it("the server stops in the middle: nothing is saved, and another try works", async () => {
        const { id, f } = await sent(2);
        const before = await state(id);
        for (let cut = 1; cut <= 9; cut++) {
          mockCutAfter = cut;
          expect([cut, (await notArrived(id, f, BACK)).status]).toEqual([cut, 500]);
          expect([cut, await state(id)]).toEqual([cut, before]);
        }
        mockCutAfter = 0;
        expect(await entries("order.parcel_came_back")).toEqual([]);
        expect((await notArrived(id, f, BACK)).status).toBe(200);
        expect(await state(id)).toEqual({ stock: 10, reserved: 2, packed: 0, shipped: 0 });
      });
    });
  },
});
