import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createProductsWorkflow,
  createStockLocationsWorkflow,
  deleteStockLocationsWorkflow,
} from "@medusajs/medusa/core-flows";
import { ASK_OWNER, mayMoveStock, packingGroups } from "../../src/admin/lib/packing";
import { resetRateLimits } from "../../src/lib/rate-limit";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { COD_PROVIDER, DELIVERY_DHAKA, seedStore } from "../../src/lib/seed-store";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(240 * 1000);

// Issue 1779: with two linked stock locations an order is packed from the one that holds its
// reservations, whatever way staff pack it, and a cancelled packing puts the stock back there.

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("packing location (issue 1779)", () => {
      let main: string;
      let branch: string;
      let owner: object;
      let store: object;
      let regionId: string;
      /** Variant and inventory items per product. */
      let items: Record<string, string>;
      let variants: Record<string, string>;

      beforeEach(async () => {
        resetRateLimits();
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        owner = (await staffUser(container, "owner")).headers;
        store = { "x-publishable-api-key": seeded.publishableKey };
        regionId = seeded.regionId;
        main = seeded.locationIds[0]!;
        const { result: places } = await createStockLocationsWorkflow(container).run({
          input: { locations: [{ name: "Branch" }] },
        });
        branch = places[0]!.id;
        await api.post(
          `/admin/stock-locations/${branch}/sales-channels`,
          { add: [seeded.salesChannelId] },
          { headers: owner },
        );
        const inventory = container.resolve(Modules.INVENTORY);
        const made = await inventory.createInventoryItems(
          ["camera", "recorder", "lens", "mount"].map((sku) => ({ sku })),
        );
        items = Object.fromEntries(made.map((i) => [i.sku!, i.id]));
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        const product = (title: string, parts: string[]) => ({
          title,
          status: ProductStatus.PUBLISHED,
          shipping_profile_id: profile!.id,
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: [
            {
              title: "Default",
              options: { Default: "Default" },
              manage_inventory: parts.length > 0,
              prices: [{ currency_code: "bdt", amount: 2500 }],
              inventory_items: parts.map((sku) => ({
                inventory_item_id: items[sku]!,
                required_quantity: 1,
              })),
            },
          ],
        });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("camera", ["camera"]),
              product("recorder", ["recorder"]),
              product("kit", ["lens", "mount"]),
              product("service", []),
            ],
          },
        });
        variants = Object.fromEntries(result.map((p) => [p.handle, p.variants[0]!.id]));
      });

      const stock = (sku: string, location_id: string, stocked_quantity: number) =>
        getContainer()
          .resolve(Modules.INVENTORY)
          .createInventoryLevels([
            { inventory_item_id: items[sku]!, location_id, stocked_quantity },
          ]);
      /** "stocked/reserved" at both locations; "-" without a stock record. */
      const levels = async (sku: string) => {
        const rows = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ inventory_item_id: items[sku]! });
        const at = (id: string) => {
          const l = rows.find((r) => r.location_id === id);
          return l ? `${Number(l.stocked_quantity)}/${Number(l.reserved_quantity)}` : "-";
        };
        return { main: at(main), branch: at(branch) };
      };

      /** An order for the products, through the storefront's checkout. */
      const order = async (lines: Record<string, number>) => {
        const post = (path: string, body: object) => api.post(path, body, { headers: store });
        const { cart } = (
          await post("/store/carts", {
            region_id: regionId,
            email: "buyer@example.test",
            shipping_address: {
              first_name: "Test",
              last_name: "Buyer",
              address_1: "Road 1",
              city: "Dhaka",
              country_code: "bd",
              phone: "01700000000",
            },
            items: Object.entries(lines).map(([p, quantity]) => ({
              variant_id: variants[p]!,
              quantity,
            })),
          })
        ).data;
        const options = await getContainer()
          .resolve(Modules.FULFILLMENT)
          .listShippingOptions({}, { relations: ["type"] });
        await post(`/store/carts/${cart.id}/shipping-methods`, {
          option_id: options.find((o) => o.type.code === DELIVERY_DHAKA)!.id,
        });
        const { payment_collection } = (
          await post("/store/payment-collections", { cart_id: cart.id })
        ).data;
        await post(`/store/payment-collections/${payment_collection.id}/payment-sessions`, {
          provider_id: COD_PROVIDER,
        });
        const { data } = await post(`/store/carts/${cart.id}/complete`, {});
        expect(data.type).toBe("order");
        const id = data.order.id as string;
        const line = (p: string) =>
          data.order.items.find((i: { product_title: string }) => i.product_title === p).id;
        return {
          id,
          display_id: data.order.display_id as number,
          pick: (...of: string[]) => of.map((p) => ({ id: line(p), quantity: lines[p]! })),
        };
      };
      /** As in orders from before issue 1775: the set's mount is at the branch, its lens is not. */
      const splitSet = async () => {
        await stock("mount", branch, 1);
        const as = { headers: owner };
        const { data } = await api.get(
          `/admin/reservations?inventory_item_id[]=${items.mount}`,
          as,
        );
        await api.post(
          `/admin/reservations/${data.reservations[0].id}`,
          { location_id: branch },
          as,
        );
        const level = `/admin/inventory-items/${items.mount}/location-levels/${main}`;
        await api.post(level, { stocked_quantity: 0 }, as);
        await api.delete(level, as);
        expect(await levels("mount")).toEqual({ main: "-", branch: "1/1" });
      };
      const pack = (id: string, body: object, headers = owner) =>
        api.post(`/admin/orders/${id}/fulfillments`, body, { headers, ...ok });
      const plan = async (id: string) =>
        (await api.get(`/admin/orders/${id}/packing-locations`, { headers: owner })).data;
      const parcels = async (id: string) => {
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "order",
            fields: ["fulfillments.id", "fulfillments.location_id", "fulfillments.canceled_at"],
            filters: { id },
          });
        return (
          data[0] as {
            fulfillments: { id: string; location_id: string; canceled_at: Date | null }[];
          }
        ).fulfillments.filter((f) => !f.canceled_at);
      };
      const cancel = async (id: string, parcel: string) => {
        const res = await api.post(
          `/admin/orders/${id}/fulfillments/${parcel}/cancel`,
          {},
          { headers: owner, ...ok },
        );
        expect([res.status, res.data.message]).toEqual([200, undefined]);
      };

      it("one reserved location: used when none is sent, and a cancel puts the stock back there", async () => {
        await stock("camera", branch, 5);
        const o = await order({ camera: 2 });
        expect(await levels("camera")).toEqual({ main: "-", branch: "5/2" });
        expect(await plan(o.id)).toEqual({
          lines: [
            {
              ...o.pick("camera")[0],
              title: "camera",
              requires_shipping: true,
              short: 0,
              location_ids: [branch],
            },
          ],
          locations: [{ id: branch, name: "Branch", editable: true }],
          // Medusa's own form starts with the delivery option's location.
          form_location_id: main,
          uses_reserved: false,
          takes_reserved: false,
          without_stock: [],
        });
        // As the order queue sends it.
        const packed = await pack(o.id, { items: o.pick("camera") });
        expect([packed.status, packed.data.message]).toEqual([200, undefined]);
        expect(await levels("camera")).toEqual({ main: "-", branch: "3/0" });
        const [parcel] = await parcels(o.id);
        expect(parcel!.location_id).toBe(branch);
        expect((await plan(o.id)).lines).toEqual([]);

        await cancel(o.id, parcel!.id);
        expect(await levels("camera")).toEqual({ main: "-", branch: "5/2" });
        // And packed again, with the location sent as Medusa's form does.
        const again = await pack(o.id, { location_id: branch, items: o.pick("camera") });
        expect(again.status).toBe(200);
        expect(await levels("camera")).toEqual({ main: "-", branch: "3/0" });
      });

      it("an order placed while the product was not counted: packed with counting off, and counting goes on after (issues 2317, 2423)", async () => {
        await stock("camera", main, 5);
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({
            entity: "variant",
            fields: ["product_id"],
            filters: { id: variants.camera! },
          });
        const path = `/admin/products/${data[0]!.product_id}/variants/${variants.camera}`;
        const count = (manage_inventory: boolean) =>
          api.post(path, { manage_inventory }, { headers: owner, ...ok });
        expect((await count(false)).status).toBe(200);
        const o = await order({ camera: 2 });
        // Nothing is held for it: counting cannot go on while it is open (issue 2423), so it is
        // never left in the shop unpackable.
        const refused = await count(true);
        expect([refused.status, refused.data.message]).toEqual([
          400,
          expect.stringContaining(
            `Order #${o.display_id} was placed while the stock was not counted`,
          ),
        ]);
        expect(await levels("camera")).toEqual({ main: "5/0", branch: "-" });

        // The way out (staff guide, chapter 3): pack it with counting off, then switch it on.
        const packed = await pack(o.id, { location_id: main, items: o.pick("camera") });
        expect([packed.status, packed.data.message]).toEqual([200, undefined]);
        expect((await count(true)).status).toBe(200);
        expect(await parcels(o.id)).toHaveLength(1);
        // The packed units did not come off the number: staff correct it.
        expect(await levels("camera")).toEqual({ main: "5/0", branch: "-" });
      });

      it("another location than the reserved one is refused and nothing is written", async () => {
        await stock("camera", branch, 5);
        const o = await order({ camera: 2 });
        // Also when the other location has stock of its own by now.
        await stock("camera", main, 9);
        const res = await pack(o.id, { location_id: main, items: o.pick("camera") });
        expect([res.status, res.data]).toEqual([
          409,
          {
            type: "not_allowed",
            code: "reserved_elsewhere",
            message:
              "The stock of this order is reserved at Branch. Pack it from there. / " +
              "এই অর্ডারের স্টক সংরক্ষিত আছে এখানে: Branch। সেখান থেকে প্যাক করুন।",
          },
        ]);
        expect(await levels("camera")).toEqual({ main: "9/0", branch: "5/2" });
        expect(await parcels(o.id)).toEqual([]);
      });

      it("products at two locations are packed per location, each cancel goes back to its own", async () => {
        await stock("camera", main, 3);
        await stock("recorder", branch, 3);
        const o = await order({ camera: 1, recorder: 2, service: 1 });
        for (const location_id of [undefined, main, branch]) {
          const res = await pack(o.id, {
            items: o.pick("camera", "recorder"),
            ...(location_id && { location_id }),
          });
          expect([res.status, res.data.code]).toEqual([409, "split_locations"]);
        }
        expect(await parcels(o.id)).toEqual([]);

        const one = await pack(o.id, { location_id: main, items: o.pick("camera", "service") });
        expect(one.status).toBe(200);
        const [first] = await parcels(o.id);
        const two = await pack(o.id, { items: o.pick("recorder") });
        expect(two.status).toBe(200);
        const second = (await parcels(o.id)).find((f) => f.id !== first!.id)!;
        expect([first!.location_id, second.location_id]).toEqual([main, branch]);
        expect(await levels("camera")).toEqual({ main: "2/0", branch: "-" });
        expect(await levels("recorder")).toEqual({ main: "-", branch: "1/0" });

        await cancel(o.id, second.id);
        expect(await levels("camera")).toEqual({ main: "2/0", branch: "-" });
        expect(await levels("recorder")).toEqual({ main: "-", branch: "3/2" });
      });

      it("a set with its parts at two locations is packed after its parts are at one", async () => {
        await stock("lens", main, 1);
        await stock("mount", main, 1);
        const o = await order({ kit: 1 });
        await splitSet();
        for (const location_id of [undefined, main, branch]) {
          const res = await pack(o.id, {
            items: o.pick("kit"),
            ...(location_id && { location_id }),
          });
          expect([res.status, res.data.code]).toEqual([409, "split_set"]);
          expect(res.data.message).toContain('The stock of "kit" is reserved at');
          for (const text of Object.values(ASK_OWNER)) expect(res.data.message).toContain(text);
        }
        expect(await parcels(o.id)).toEqual([]);

        // What the text asks for, with the calls of Medusa's Inventory and Reservations pages.
        const edit = async (path: string, body: object) =>
          expect((await api.post(path, body, { headers: owner, ...ok })).status).toBe(200);
        const [reservation] = await getContainer()
          .resolve(Modules.INVENTORY)
          .listReservationItems({ inventory_item_id: items.mount! });
        // "Order ID" in the Reservations list of the item's page, for who may see orders.
        const list = async (role: string, headers: object) => {
          const url = `/admin/reservations?inventory_item_id[]=${items.mount}`;
          const res = await api.get(url, { headers, ...ok });
          return [role, res.status, res.data.reservations?.[0]?.line_item];
        };
        expect(await list("owner", owner)).toEqual(["owner", 200, { order_id: o.id }]);
        for (const [role, status] of [
          ["content_seo", 200],
          ["writer", 403],
        ] as const) {
          const { headers } = await staffUser(getContainer(), role);
          expect(await list(role, headers)).toEqual([role, status, undefined]);
        }
        const level = `/admin/inventory-items/${items.mount}/location-levels`;
        await edit(level, { location_id: main, stocked_quantity: 1 });
        await edit(`/admin/reservations/${reservation!.id}`, { location_id: main });
        await edit(`${level}/${branch}`, { stocked_quantity: 0 });
        expect(await levels("mount")).toEqual({ main: "1/1", branch: "0/0" });

        expect((await pack(o.id, { items: o.pick("kit") })).status).toBe(200);
        expect(await levels("lens")).toEqual({ main: "0/0", branch: "-" });
        expect(await levels("mount")).toEqual({ main: "0/0", branch: "0/0" });
        const [parcel] = await parcels(o.id);
        expect(parcel!.location_id).toBe(main);
        await cancel(o.id, parcel!.id);
        expect(await levels("lens")).toEqual({ main: "1/1", branch: "-" });
        expect(await levels("mount")).toEqual({ main: "1/1", branch: "0/0" });
      });

      it("cash: a service handed over never has it, also while a set's parts are at two locations", async () => {
        await stock("lens", main, 1);
        await stock("mount", main, 1);
        const o = await order({ kit: 1, service: 1 });
        await splitSet();
        const [service] = o.pick("service");
        await getContainer()
          .resolve(Modules.ORDER)
          .updateOrderLineItems(service!.id, { requires_shipping: false });
        const cash = async () =>
          (await api.get(`/admin/orders/${o.id}/parcel-cash`, { headers: owner })).data as {
            parcels: { id: string; cod_amount: number | null }[];
            uncollected: number | null;
          };
        const amount = async (id: string) =>
          (await cash()).parcels.find((x) => x.id === id)!.cod_amount;
        const edit = (path: string, body: object) => api.post(path, body, { headers: owner });

        expect((await pack(o.id, { items: o.pick("service") })).status).toBe(200);
        const [handed] = await parcels(o.id);
        expect(await amount(handed!.id)).toBe(0);
        await edit(`/admin/orders/${o.id}/fulfillments/${handed!.id}/mark-as-delivered`, {});
        expect((await pack(o.id, { items: o.pick("kit") })).data.code).toBe("split_set");
        expect(await cash()).toMatchObject({ parcels: [{ cod_amount: 0 }], uncollected: 0 });

        const [reservation] = await getContainer()
          .resolve(Modules.INVENTORY)
          .listReservationItems({ inventory_item_id: items.mount! });
        await stock("mount", main, 1);
        await edit(`/admin/reservations/${reservation!.id}`, { location_id: main });
        expect((await pack(o.id, { items: o.pick("kit") })).status).toBe(200);
        const set = (await parcels(o.id)).find((x) => x.id !== handed!.id)!;
        expect(await amount(handed!.id)).toBe(0);
        expect(await amount(set.id)).toBeGreaterThan(0);
        expect((await cash()).uncollected).toBe(0);
      });

      it("the plan leaves out the payment fee, keeps delivery kinds apart and names a deleted location", async () => {
        await stock("camera", branch, 5);
        const o = await order({ camera: 1, service: 1 });
        const orders = getContainer().resolve(Modules.ORDER);
        await orders.createOrderLineItems([
          {
            order_id: o.id,
            title: "Online payment fee",
            quantity: 1,
            unit_price: 50,
            requires_shipping: false,
            metadata: { payment_fee: { code: "sslcommerz", percent: 2 } },
          },
        ] as never);
        const [service] = o.pick("service");
        await orders.updateOrderLineItems(service!.id, { requires_shipping: false });
        const shown = await plan(o.id);
        expect(
          shown.lines.map((l: { title: string; requires_shipping: boolean }) => [
            l.title,
            l.requires_shipping,
          ]),
        ).toEqual([
          ["camera", true],
          ["service", false],
        ]);
        // What the section on the order page sends for it.
        const { groups } = packingGroups(shown)!;
        expect(groups).toHaveLength(1);
        const body = {
          location_id: groups[0]!.location.id,
          items: groups[0]!.lines.map((l) => ({ id: l.id, quantity: l.quantity })),
        };
        expect((await pack(o.id, body)).status).toBe(200);
        expect(await levels("camera")).toEqual({ main: "-", branch: "4/0" });

        const second = await order({ camera: 1 });
        // The admin refuses this while stock is there (issue 2027); orders from before stay.
        await deleteStockLocationsWorkflow(getContainer()).run({ input: { ids: [branch] } });
        expect((await plan(second.id)).locations).toEqual([
          { id: branch, name: null, editable: true },
        ]);
        for (const location_id of [undefined, branch, main]) {
          const res = await pack(second.id, {
            items: second.pick("camera"),
            ...(location_id && { location_id }),
          });
          expect([res.status, res.data.code]).toEqual([409, "deleted_location"]);
          const [en, bn] = res.data.message.split(" / ");
          expect(en).toContain("This stock is reserved at a deleted location.");
          expect(bn).toContain("এই স্টক মুছে ফেলা একটি লোকেশনে সংরক্ষিত।");
          for (const [text, ask] of [
            [en, ASK_OWNER.en],
            [bn, ASK_OWNER.bn],
          ]) {
            expect(text.endsWith(`${ask} Order ID: ${second.id}`)).toBe(true);
          }
        }
        expect(await parcels(second.id)).toEqual([]);

        // Medusa's Edit form reads the stock level at the deleted location: it stays.
        const { inventory_item } = (
          await api.get(`/admin/inventory-items/${items.camera}`, { headers: owner })
        ).data;
        expect(
          inventory_item.location_levels.map((l: { location_id: string }) => l.location_id),
        ).toEqual([branch]);

        // What the text asks for, with the calls of the item's page in Inventory.
        const edit = async (path: string, body: object) =>
          expect((await api.post(path, body, { headers: owner, ...ok })).status).toBe(200);
        const [reservation] = await getContainer()
          .resolve(Modules.INVENTORY)
          .listReservationItems({ inventory_item_id: items.camera! });
        await edit(`/admin/inventory-items/${items.camera}/location-levels`, {
          location_id: main,
          stocked_quantity: 4,
        });
        await edit(`/admin/reservations/${reservation!.id}`, { location_id: main });
        expect((await pack(second.id, { items: second.pick("camera") })).status).toBe(200);
        expect((await levels("camera")).main).toBe("3/0");
        expect((await parcels(second.id))[0]!.location_id).toBe(main);
      });

      it("two people packing at once: one parcel, the stock is taken once", async () => {
        await stock("camera", branch, 5);
        const o = await order({ camera: 2 });
        const both = await Promise.all([1, 2].map(() => pack(o.id, { items: o.pick("camera") })));
        expect(both.filter((r) => r.status === 200)).toHaveLength(1);
        expect(await parcels(o.id)).toHaveLength(1);
        expect(await levels("camera")).toEqual({ main: "-", branch: "3/0" });
      });

      it("permissions, unknown orders and bodies that are not valid", async () => {
        await stock("camera", branch, 5);
        const o = await order({ camera: 1 });
        const path = `/admin/orders/${o.id}/packing-locations`;
        const get = (p: string, headers: object) => api.get(p, { headers, ...ok });
        expect((await get(path, {})).status).toBe(401);
        const writer = (await staffUser(getContainer(), "writer")).headers;
        expect((await get(path, writer)).status).toBe(403);
        expect((await pack(o.id, { items: o.pick("camera") }, writer)).status).toBe(403);
        expect((await get("/admin/orders/order_none/packing-locations", owner)).status).toBe(404);
        for (const body of [{}, { items: "x" }, { items: [null] }, { items: [{ id: 1 }] }]) {
          expect((await pack(o.id, body)).status).toBe(400);
        }

        // Staff limited to the showroom: told who packs it, and refused either way.
        const showroom = await staffUser(getContainer());
        await getContainer()
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserRole(showroom.user.id, "warehouse_stock", main);
        const seen = await get(path, showroom.headers);
        expect(seen.data.locations).toEqual([{ id: branch, name: "Branch", editable: false }]);
        // Who reads "ask the Owner": everyone who cannot move the stock.
        const manager = (await staffUser(getContainer(), "order_manager")).headers;
        const mayMove = async (headers: object) => {
          const me = (await get("/admin/me/permissions", headers)).data;
          return mayMoveStock(
            me.permissions.includes("stock.edit"),
            (await get(path, headers)).data,
          );
        };
        expect(await mayMove(owner)).toBe(true);
        expect(await mayMove(manager)).toBe(false);
        expect(await mayMove(showroom.headers)).toBe(false);
        const own = { location_id: main, items: o.pick("camera") };
        expect((await pack(o.id, own, showroom.headers)).status).toBe(409);
        const other = { ...own, location_id: branch };
        expect((await pack(o.id, other, showroom.headers)).status).toBe(403);
        expect(await levels("camera")).toEqual({ main: "-", branch: "5/1" });
      });
    });
  },
});
