import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createProductsWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
} from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { stockChangedMessage, STOCK_QUANTITY_MESSAGE } from "../../src/lib/stock-edit-check";
import { waitForAuditEntries } from "../helpers/audit";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };

type Row = {
  product_title: string;
  sku: string | null;
  inventory_item_id: string | null;
  levels: Record<string, { stocked: number; reserved: number }>;
  available: number;
  status: string;
};
type Body = {
  locations: {
    id: string;
    name: string;
    skus_in_stock: number;
    sells: boolean;
    editable: boolean;
  }[];
  rows: Row[];
  count: number;
  offset: number;
  limit: number;
  product_status?: string;
};

// Stock by location (issue 315): the matrix is the inventory levels, the low-stock filter is the
// shop's stock state, pages are cut on the server, the route needs `stock.view`, and everyone
// sees every location; staff limited to a location may edit their own only (issue 1615).

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("GET /admin/stock-by-location (issue 315)", () => {
      let own: string;
      let other: string;
      let items: Record<string, string>;
      let channel: string;
      let owner: Record<string, string>;
      let writer: Record<string, string>;
      let scoped: Record<string, string>;
      let viewer: Record<string, string>;

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        own = seeded.locationIds[0]!;
        channel = seeded.salesChannelId;
        other = (
          await container
            .resolve(Modules.STOCK_LOCATION)
            .createStockLocations({ name: "Second warehouse" })
        ).id;
        // The shop sells from it too (issue 1761).
        await linkSalesChannelsToStockLocationWorkflow(container).run({
          input: { id: other, add: [seeded.salesChannelId] },
        });

        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        const product = (title: string, sku: string, manage_inventory = true) => ({
          title,
          status: ProductStatus.PUBLISHED,
          shipping_profile_id: profile!.id,
          options: [{ title: "Default", values: ["Default"] }],
          sales_channels: [{ id: seeded.salesChannelId }],
          variants: [
            {
              title: "Default",
              sku,
              options: { Default: "Default" },
              manage_inventory,
              prices: [{ currency_code: "bdt", amount: 2500 }],
            },
          ],
        });
        await createProductsWorkflow(container).run({
          input: {
            products: [
              product("Alpha camera", "SBL-A"), // 10 here + 5 there: in stock
              product("Bravo camera", "SBL-B"), // 0 here + 6 there: in stock; out at "here" alone
              product("Charlie recorder", "SBL-C"), // 2 here: low (the default level is 4)
              product("Delta cable", "SBL-D", false), // stock not tracked: not in the matrix
              product("Echo recorder", "SBL-E"), // tracked, no level anywhere: out
            ],
          },
        });
        const inventory = container.resolve(Modules.INVENTORY);
        items = Object.fromEntries(
          (await inventory.listInventoryItems({ sku: ["SBL-A", "SBL-B", "SBL-C"] })).map((i) => [
            i.sku!,
            i.id,
          ]),
        );
        const level = (sku: string, location_id: string, stocked_quantity: number) => ({
          inventory_item_id: items[sku]!,
          location_id,
          stocked_quantity,
        });
        await inventory.createInventoryLevels([
          level("SBL-A", own, 10),
          level("SBL-A", other, 5),
          level("SBL-B", own, 0),
          level("SBL-B", other, 6),
          level("SBL-C", own, 2),
        ]);

        owner = (await staffUser(container, "owner")).headers;
        writer = (await staffUser(container, "writer")).headers; // no stock.view
        const limited = await staffUser(container, "warehouse_stock");
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserRole(limited.user.id, "warehouse_stock", own);
        scoped = limited.headers;
        viewer = (await staffUser(container, "sales_showroom")).headers; // stock.view only
      });

      const get = (query = "", headers = owner) =>
        api.get(`/admin/stock-by-location${query}`, { headers, ...ok }) as Promise<{
          status: number;
          data: Body;
        }>;
      const skus = (res: { data: Body }) => res.data.rows.map((r) => r.sku);

      it("needs stock.view", async () => {
        expect((await api.get("/admin/stock-by-location", ok)).status).toBe(401);
        expect((await get("", writer)).status).toBe(403);
        expect((await get("")).status).toBe(200);
      });

      it("the matrix is the inventory levels; cards count the products in stock; no price leaves", async () => {
        const res = await get("");
        expect(res.data).toMatchObject({ count: 4, offset: 0, limit: 50 });
        expect(skus(res)).toEqual(["SBL-A", "SBL-B", "SBL-C", "SBL-E"]);
        const [a, b, c, e] = res.data.rows;
        expect(a).toMatchObject({
          product_title: "Alpha camera",
          inventory_item_id: items["SBL-A"],
          levels: { [own]: { stocked: 10, reserved: 0 }, [other]: { stocked: 5, reserved: 0 } },
          available: 15,
          status: "in",
        });
        expect(b).toMatchObject({
          levels: { [own]: { stocked: 0, reserved: 0 }, [other]: { stocked: 6, reserved: 0 } },
          status: "in",
        });
        expect(c).toMatchObject({ levels: { [own]: { stocked: 2, reserved: 0 } }, status: "low" });
        expect(e).toMatchObject({ levels: {}, available: 0, status: "out" });

        const card = (id: string) => res.data.locations.find((l) => l.id === id);
        expect(card(own)).toMatchObject({ skus_in_stock: 2 }); // Alpha, Charlie
        expect(card(other)).toEqual({
          id: other,
          name: "Second warehouse",
          skus_in_stock: 2,
          sells: true,
          editable: true,
        });
        expect(JSON.stringify(res.data)).not.toMatch(/price|cost|amount|\b2500\b/i);
      });

      it("a location unlinked from the shop keeps its column but no longer counts (issue 1761)", async () => {
        expect((await get("?q=SBL-B")).data.rows[0]).toMatchObject({ available: 6, status: "in" });
        await linkSalesChannelsToStockLocationWorkflow(getContainer()).run({
          input: { id: other, remove: [channel] },
        });
        const { rows, locations } = (await get("")).data;
        expect(Object.fromEntries(locations.map((l) => [l.id, l.sells]))).toEqual({
          [own]: true,
          [other]: false,
        });
        expect(rows.map((r) => [r.sku, r.available, r.status])).toEqual([
          ["SBL-A", 10, "in"],
          ["SBL-B", 0, "out"],
          ["SBL-C", 2, "low"],
          ["SBL-E", 0, "out"],
        ]);
        expect(rows[1]!.levels[other]).toEqual({ stocked: 6, reserved: 0 });
      });

      it("a reservation (an order waiting to be packed) shows at once, and so does its release", async () => {
        const row = async () => (await get("?q=SBL-C")).data.rows[0]!;
        expect(await row()).toMatchObject({ available: 2, status: "low" });
        const inventory = getContainer().resolve(Modules.INVENTORY);
        const reservation = await inventory.createReservationItems({
          inventory_item_id: items["SBL-C"]!,
          location_id: own,
          quantity: 2,
        });
        expect(await row()).toMatchObject({
          levels: { [own]: { stocked: 2, reserved: 2 } },
          available: 0,
          status: "out",
        });
        await inventory.deleteReservationItems(reservation.id);
        expect(await row()).toMatchObject({
          levels: { [own]: { stocked: 2, reserved: 0 } },
          available: 2,
          status: "low",
        });
      });

      it("low stock only, search and pages are worked out on the server", async () => {
        const low = await get("?low=true");
        expect(low.data.count).toBe(2);
        expect(skus(low)).toEqual(["SBL-C", "SBL-E"]);

        expect(skus(await get("?q=sbl-b"))).toEqual(["SBL-B"]);
        expect(skus(await get("?q=RECORDER"))).toEqual(["SBL-C", "SBL-E"]);
        expect(skus(await get("?q=camera&low=true"))).toEqual([]);

        const first = await get("?limit=3");
        expect(first.data).toMatchObject({ count: 4, limit: 3, offset: 0 });
        expect(skus(first)).toEqual(["SBL-A", "SBL-B", "SBL-C"]);
        const second = await get("?limit=3&offset=3");
        expect(second.data).toMatchObject({ count: 4, offset: 3 });
        expect(skus(second)).toEqual(["SBL-E"]);

        for (const bad of ["?limit=0", "?limit=101", "?offset=-1", "?low=yes"]) {
          expect([bad, (await get(bad)).status]).toEqual([bad, 400]);
        }
      });

      it("staff limited to a location see every location, and may edit their own only (issue 1615)", async () => {
        const [all, mine] = [await get(""), await get("", scoped)];
        expect(mine.status).toBe(200);
        // The same rows, quantities and states as the Owner: Bravo (0 here, 6 there) is in stock.
        expect(mine.data.rows).toEqual(all.data.rows);
        expect(mine.data.rows.map((r) => [r.sku, r.available, r.status])).toEqual([
          ["SBL-A", 15, "in"],
          ["SBL-B", 6, "in"],
          ["SBL-C", 2, "low"],
          ["SBL-E", 0, "out"],
        ]);
        expect(skus(await get("?low=true", scoped))).toEqual(["SBL-C", "SBL-E"]);

        const editable = (res: { data: Body }) =>
          Object.fromEntries(res.data.locations.map((l) => [l.id, l.editable]));
        expect(editable(all)).toEqual({ [own]: true, [other]: true });
        expect(editable(mine)).toEqual({ [own]: true, [other]: false });
        // The flag comes from the staff member's access: a query parameter cannot change it.
        const asked = await get(`?editable=true&location_id=${other}`, scoped);
        expect(editable(asked)).toEqual({ [own]: true, [other]: false });
        // A role that may only look edits nowhere.
        expect(editable(await get("", viewer))).toEqual({ [own]: false, [other]: false });
      });

      it("a quantity changed in place (Medusa's stock route) is role- and location-checked, audited, and shows in the matrix", async () => {
        const path = (location: string) =>
          `/admin/inventory-items/${items["SBL-A"]}/location-levels/${location}`;
        const post = (location: string, headers: Record<string, string>) =>
          api.post(path(location), { stocked_quantity: 1 }, { headers, ...ok });

        expect((await post(own, writer)).status).toBe(403);
        expect((await post(own, viewer)).status).toBe(403);
        // A cell of another location, which the scoped user now sees: the write is still refused.
        expect((await post(other, scoped)).status).toBe(403);
        expect((await get("", scoped)).data.rows[0]).toMatchObject({
          levels: { [own]: { stocked: 10 }, [other]: { stocked: 5 } },
          available: 15,
        });

        expect((await post(own, scoped)).status).toBe(200);
        expect((await get("")).data.rows[0]).toMatchObject({
          levels: { [own]: { stocked: 1 }, [other]: { stocked: 5 } },
          available: 6,
        });
        expect((await get("", scoped)).data.rows[0]).toMatchObject({ available: 6, status: "in" });
        const audit = await waitForAuditEntries(getContainer(), { action: "stock.adjust" });
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({ entity_id: `${items["SBL-A"]}:${own}` });
      });

      it("one product by its id, whatever its name, with the product's state as the shop shows it (issue 2335)", async () => {
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({ entity: "product", fields: ["id", "title"] });
        const idOf = (title: string) => data.find((p) => p.title === title)!.id;
        const bravo = await get(`?product_id=${idOf("Bravo camera")}`);
        expect([skus(bravo), bravo.data.count]).toEqual([["SBL-B"], 1]);
        expect(bravo.data.product_status).toBe("in");
        const charlie = await get(`?product_id=${idOf("Charlie recorder")}`, viewer);
        expect([skus(charlie), charlie.data.product_status]).toEqual([["SBL-C"], "low"]);
        // Not counted: no row, and the shop sells it.
        const delta = await get(`?product_id=${idOf("Delta cable")}`);
        expect([skus(delta), delta.data.product_status]).toEqual([[], "in"]);
        expect((await get("")).data).not.toHaveProperty("product_status");
        expect((await get(`?product_id=${idOf("Bravo camera")}`, writer)).status).toBe(403);
        for (const bad of ["?product_id=", "?product_id=Bravo", "?product_id=variant_01"]) {
          expect([bad, (await get(bad)).status]).toEqual([bad, 400]);
        }
      });

      it("several products by their ids, for one page of Catalogue → Prices (issue 2319)", async () => {
        const { data } = await getContainer()
          .resolve(ContainerRegistrationKeys.QUERY)
          .graph({ entity: "product", fields: ["id", "title"] });
        const idOf = (title: string) => data.find((p) => p.title === title)!.id;
        const both = await get(
          `?product_ids=${idOf("Charlie recorder")},${idOf("Bravo camera")},${idOf("Delta cable")}`,
        );
        expect([skus(both), both.data.count]).toEqual([["SBL-B", "SBL-C"], 2]);
        expect(both.data).not.toHaveProperty("product_status");
        expect((await get(`?product_ids=${idOf("Bravo camera")}`, writer)).status).toBe(403);
        const many = Array.from({ length: 51 }, () => idOf("Bravo camera")).join(",");
        for (const bad of ["?product_ids=", "?product_ids=Bravo", `?product_ids=${many}`]) {
          expect([bad, (await get(bad)).status]).toEqual([bad, 400]);
        }
      });

      describe("counting switched off and on again (issue 2317)", () => {
        const variant = async (sku: string) => {
          const { data } = await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "variant",
              fields: [
                "id",
                "product_id",
                "inventory_items.inventory_item_id",
                "inventory_items.required_quantity",
              ],
              filters: { sku },
            });
          return data[0] as unknown as {
            id: string;
            product_id: string;
            inventory_items?: { inventory_item_id: string; required_quantity: number }[];
          };
        };
        const parts = async (sku: string) =>
          ((await variant(sku)).inventory_items ?? [])
            .map((i) => [i.inventory_item_id, i.required_quantity])
            .sort();
        const count = async (sku: string, manage_inventory: boolean | string, headers = owner) => {
          const v = await variant(sku);
          return api.post(
            `/admin/products/${v.product_id}/variants/${v.id}`,
            { manage_inventory },
            { headers, ...ok },
          );
        };

        it("never counted: a new stock item, at no location yet", async () => {
          expect(await parts("SBL-D")).toEqual([]);
          expect((await count("SBL-D", true)).status).toBe(200);
          expect(await parts("SBL-D")).toHaveLength(1);
          expect((await get("?q=SBL-D")).data.rows[0]).toMatchObject({ levels: {}, status: "out" });
        });

        it("counted before: the same stock item comes back with its numbers, every time", async () => {
          for (let i = 0; i < 2; i++) {
            expect((await count("SBL-A", false)).status).toBe(200);
            expect(await parts("SBL-A")).toEqual([]);
            expect((await count("SBL-A", true)).status).toBe(200);
            expect(await parts("SBL-A")).toEqual([[items["SBL-A"], 1]]);
          }
          expect((await get("?q=SBL-A")).data.rows[0]).toMatchObject({
            inventory_item_id: items["SBL-A"],
            levels: { [own]: { stocked: 10 }, [other]: { stocked: 5 } },
          });
        });

        it("a kit keeps the parts it had last, not one that was taken out before", async () => {
          const kit = await variant("SBL-E");
          const link = getContainer().resolve(ContainerRegistrationKeys.LINK);
          const part = (inventory_item_id: string) => ({
            [Modules.PRODUCT]: { variant_id: kit.id },
            [Modules.INVENTORY]: { inventory_item_id },
          });
          const first = kit.inventory_items![0]!.inventory_item_id;
          await link.create([
            { ...part(items["SBL-A"]!), data: { required_quantity: 1 } },
            { ...part(items["SBL-C"]!), data: { required_quantity: 2 } },
          ]);
          await link.dismiss([part(first)]);
          const before = await parts("SBL-E");
          expect(before).toHaveLength(2);

          expect((await count("SBL-E", false)).status).toBe(200);
          expect((await count("SBL-E", true)).status).toBe(200);
          expect(await parts("SBL-E")).toEqual(before);
        });

        it("a save that is refused links nothing", async () => {
          expect((await count("SBL-A", false)).status).toBe(200);
          expect((await count("SBL-A", true, viewer)).status).toBe(403);
          const v = await variant("SBL-A");
          const bad = await api.post(
            `/admin/products/${v.product_id}/variants/${v.id}`,
            { manage_inventory: true, no_such_field: 1 },
            { headers: owner, ...ok },
          );
          expect(bad.status).toBe(400);
          expect(await parts("SBL-A")).toEqual([]);
        });

        /** The catalogue form of a role that may edit products, but not stock. */
        const editor = async () => {
          const rbac = getContainer().resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE);
          const role = await rbac.createRoles({
            key: "catalogue_editor",
            name: { en: "Catalogue editor", bn: "Catalogue editor" },
            description: { en: "", bn: "" },
          });
          for (const permission_key of ["catalogue.view", "catalogue.edit"]) {
            await rbac.createRolePermissions({ role_id: role.id, permission_key });
          }
          const staff = await staffUser(getContainer(), "writer");
          await rbac.setUserRole(staff.user.id, role.key);
          return staff.headers;
        };
        const dismiss = async (sku: string) =>
          getContainer()
            .resolve(ContainerRegistrationKeys.LINK)
            .dismiss({
              [Modules.PRODUCT]: { variant_id: (await variant(sku)).id },
              [Modules.INVENTORY]: { inventory_item_id: items[sku]! },
            });

        it("relinks only when counting was off: a counted variant keeps the items it has", async () => {
          const without = await editor();
          expect((await count("SBL-A", false, without)).status).toBe(403);
          // Counted, its item taken out by hand: that stays so, whoever sends the flag.
          await dismiss("SBL-A");
          for (const headers of [without, owner]) {
            await count("SBL-A", true, headers);
            expect((await parts("SBL-A")).map(([id]) => id)).not.toContain(items["SBL-A"]);
          }
          // Counted with its item: nothing changes, and the form of the other role still saves.
          const before = await parts("SBL-B");
          for (const headers of [without, owner]) {
            expect((await count("SBL-B", true, headers)).status).toBe(200);
            expect(await parts("SBL-B")).toEqual(before);
          }
          // Off: switching it on needs the stock permission.
          expect((await count("SBL-C", false)).status).toBe(200);
          expect((await count("SBL-C", true, without)).status).toBe(403);
          expect(await parts("SBL-C")).toEqual([]);
        });

        it("the flag as text, and several variants in one batch", async () => {
          const before = [await parts("SBL-A"), await parts("SBL-B")];
          expect((await count("SBL-A", "false")).status).toBe(200);
          expect(await parts("SBL-A")).toEqual([]);
          expect((await count("SBL-A", "true")).status).toBe(200);
          expect(await parts("SBL-A")).toEqual(before[0]);

          const batch = async (sku: string, manage_inventory: boolean | string) => {
            const v = await variant(sku);
            return api.post(
              `/admin/products/${v.product_id}/variants/batch`,
              { update: [{ id: v.id, manage_inventory }] },
              { headers: owner, ...ok },
            );
          };
          for (const flag of [true, "true"]) {
            expect((await batch("SBL-B", false)).status).toBe(200);
            expect(await parts("SBL-B")).toEqual([]);
            expect((await batch("SBL-B", flag)).status).toBe(200);
            expect(await parts("SBL-B")).toEqual(before[1]);
          }
        });

        /** `POST /admin/products/batch` switching counting on for these variants (issue 2427). */
        const productsBatch = async (...skus: string[]) => {
          const vs = await Promise.all(skus.map(variant));
          return api.post(
            "/admin/products/batch",
            {
              update: [...new Set(vs.map((v) => v.product_id))].map((id) => ({
                id,
                variants: vs
                  .filter((v) => v.product_id === id)
                  .map((v) => ({ id: v.id, manage_inventory: true })),
              })),
            },
            { headers: owner, ...ok },
          );
        };
        const counted = async (sku: string) => {
          const { data } = await getContainer()
            .resolve(ContainerRegistrationKeys.QUERY)
            .graph({
              entity: "variant",
              fields: ["manage_inventory"],
              filters: { id: (await variant(sku)).id },
            });
          return (data[0] as { manage_inventory: boolean }).manage_inventory;
        };

        it("the products batch route gives variants their items back too (issue 2427)", async () => {
          const before = [await parts("SBL-A"), await parts("SBL-B")];
          for (const sku of ["SBL-A", "SBL-B"]) expect((await count(sku, false)).status).toBe(200);
          const res = await productsBatch("SBL-A", "SBL-B");
          expect([res.status, res.data.message]).toEqual([200, undefined]);
          expect([await parts("SBL-A"), await parts("SBL-B")]).toEqual(before);
          expect((await get("?q=SBL-A")).data.rows[0]).toMatchObject({
            inventory_item_id: items["SBL-A"],
            levels: { [own]: { stocked: 10 }, [other]: { stocked: 5 } },
          });
          // Already counted with its item: nothing changes.
          expect((await productsBatch("SBL-A")).status).toBe(200);
          expect(await parts("SBL-A")).toEqual(before[0]);
        });

        it("the products batch route refuses half a kit before writing anything (issue 2427)", async () => {
          // SBL-E made of its own item and SBL-C's, then not counted, then SBL-C's item deleted.
          const kit = await variant("SBL-E");
          await getContainer()
            .resolve(ContainerRegistrationKeys.LINK)
            .create({
              [Modules.PRODUCT]: { variant_id: kit.id },
              [Modules.INVENTORY]: { inventory_item_id: items["SBL-C"]! },
              data: { required_quantity: 1 },
            });
          expect(await parts("SBL-E")).toHaveLength(2);
          expect((await count("SBL-E", false)).status).toBe(200);
          await getContainer()
            .resolve(Modules.INVENTORY)
            .softDeleteInventoryItems([items["SBL-C"]!]);
          const res = await productsBatch("SBL-E");
          expect(res.status).toBe(400);
          expect(res.data.message).toContain("A part of this kit was deleted");
          expect(await counted("SBL-E")).toBe(false);
          expect(await parts("SBL-E")).toEqual([]);
        });

        it("refused while an open order placed without counting holds no stock (issue 2423)", async () => {
          const before = await parts("SBL-A");
          expect((await count("SBL-A", false)).status).toBe(200);
          const v = await variant("SBL-A");
          const orders = getContainer().resolve(Modules.ORDER);
          const [open, packed] = await orders.createOrders(
            [1, 2].map(() => ({
              currency_code: "bdt",
              email: "buyer@example.test",
              items: [{ title: "Alpha", quantity: 1, unit_price: 5000, variant_id: v.id }],
            })),
          );
          // One is packed already: it needs no stock any more.
          const { rows } = await getContainer()
            .resolve(ContainerRegistrationKeys.PG_CONNECTION)
            .raw(
              `update order_item set fulfilled_quantity = 1,
                      raw_fulfilled_quantity = '{"value":"1","precision":20}'::jsonb
                where order_id = ? returning id`,
              [packed!.id],
            );
          expect(rows).toHaveLength(1);
          const refused = `Order #${open!.display_id} was placed while the stock was not counted`;
          const one = await count("SBL-A", true);
          expect([one.status, one.data.message]).toEqual([400, expect.stringContaining(refused)]);
          const batch = await productsBatch("SBL-A");
          expect([batch.status, batch.data.message]).toEqual([
            400,
            expect.stringContaining(refused),
          ]);
          expect(await counted("SBL-A")).toBe(false);
          expect(await parts("SBL-A")).toEqual([]);
          // Cancelled: counting goes on, with its own item back.
          await orders.cancel(open!.id);
          expect((await count("SBL-A", true)).status).toBe(200);
          expect(await parts("SBL-A")).toEqual(before);
        });

        it("a save that fails later on links nothing either, and the next one still works", async () => {
          const before = await parts("SBL-A");
          expect((await count("SBL-A", false)).status).toBe(200);
          const v = await variant("SBL-A");
          for (const [path, body] of [
            [v.id, { manage_inventory: true, sku: "SBL-B" }],
            ["batch", { update: [{ id: v.id, manage_inventory: true, sku: "SBL-B" }] }],
          ] as const) {
            const taken = await api.post(`/admin/products/${v.product_id}/variants/${path}`, body, {
              headers: owner,
              ...ok,
            });
            expect([path, taken.status]).toEqual([path, 400]);
            expect(await parts("SBL-A")).toEqual([]);
          }
          expect((await count("SBL-A", true)).status).toBe(200);
          expect(await parts("SBL-A")).toEqual(before);
        });

        it("the activity log shows that counting was switched, and the stock items", async () => {
          const v = await variant("SBL-A");
          const entry = { action: "variant.update", entity_id: v.id };
          const seen = (state: unknown) => {
            const s = state as {
              manage_inventory: boolean;
              inventory_items?: { inventory_item_id: string }[];
            };
            return [s.manage_inventory, (s.inventory_items ?? []).map((i) => i.inventory_item_id)];
          };
          await count("SBL-A", false);
          const [off] = await waitForAuditEntries(getContainer(), entry);
          expect([seen(off!.before), seen(off!.after)]).toEqual([
            [true, [items["SBL-A"]]],
            [false, []],
          ]);
          await count("SBL-A", true);
          const both = await waitForAuditEntries(getContainer(), entry, 2);
          const on = both.find((e) => e.id !== off!.id)!;
          expect([seen(on.before), seen(on.after)]).toEqual([
            [false, []],
            [true, [items["SBL-A"]]],
          ]);
        });
      });

      describe("a quantity changed in place (issue 1813)", () => {
        const save = (body: object, headers = owner) =>
          api.post(`/admin/inventory-items/${items["SBL-A"]}/location-levels/${own}`, body, {
            headers,
            ...ok,
          });
        const now = async () => (await get("?q=SBL-A")).data.rows[0]!.levels[own]!.stocked;

        it("two people who saw the same figure: the second gets a 409 with the new one, then decides again", async () => {
          const answers = await Promise.all([
            save({ stocked_quantity: 8, expected_quantity: 10 }),
            save({ stocked_quantity: 9, expected_quantity: 10 }, scoped),
          ]);
          expect(answers.map((r) => r.status).sort()).toEqual([200, 409]);
          const stock = answers[0].status === 200 ? 8 : 9;
          expect(await now()).toBe(stock);
          const refused = answers.find((r) => r.status === 409)!;
          expect(refused.data.message).toBe(stockChangedMessage(stock));
          await waitForAuditEntries(getContainer(), { action: "stock.adjust" });

          expect((await save({ stocked_quantity: 5, expected_quantity: stock })).status).toBe(200);
          expect(await now()).toBe(5);
          // The refused save is not in the activity log.
          const audit = await waitForAuditEntries(getContainer(), { action: "stock.adjust" }, 2);
          const qty = (v: unknown) => Number((v as { stocked_quantity: unknown }).stocked_quantity);
          expect(
            audit.map((e) => [qty(e.before), qty(e.after)]).sort((a, b) => b[0]! - a[0]!),
          ).toEqual([
            [10, stock],
            [stock, 5],
          ]);
        });

        it("the figure is for staff who may write: without the permission it is a 403", async () => {
          const res = await save({ stocked_quantity: 8, expected_quantity: 3 }, viewer);
          expect(res.status).toBe(403);
          expect(JSON.stringify(res.data)).not.toContain("10");
        });

        it("the server has the limits of the box: whole numbers from 0 to 1,000,000", async () => {
          for (const bad of [-1, 2.5, 1_000_001]) {
            const res = await save({ stocked_quantity: bad, expected_quantity: 10 });
            expect([bad, res.status, res.data.message]).toEqual([bad, 400, STOCK_QUANTITY_MESSAGE]);
            const batch = await api.post(
              "/admin/inventory-items/location-levels/batch",
              {
                update: [
                  {
                    inventory_item_id: items["SBL-A"],
                    location_id: own,
                    stocked_quantity: bad,
                  },
                ],
              },
              { headers: owner, ...ok },
            );
            expect([bad, batch.status]).toEqual([bad, 400]);
          }
          expect(await now()).toBe(10);
          expect((await save({ stocked_quantity: 1_000_000 })).status).toBe(200);
          expect((await save({ stocked_quantity: 0, expected_quantity: 1_000_000 })).status).toBe(
            200,
          );
          expect(await now()).toBe(0);
        });
      });
    });
  },
});
