import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { ambiguousLocationMessage } from "../../src/lib/stock-count";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const SKU = "LOC-CAM-1";

// Location scope on stock writes (issue 1541): a Warehouse / Stock user limited to location A
// cannot write location B's stock by any route that names a location (path, body, batch arrays,
// batch deletes by level id, stock count). Each refusal is a 403 with an audit row and changes
// nothing; the same calls at their own location work, and unscoped staff keep full access.

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("location scope on stock writes (issue 1541)", () => {
      let seeded: SeedStoreResult;
      let own: { id: string; name: string };
      let other: { id: string; name: string };
      let item: string;
      let level: { own: string; other: string };
      let scoped: Awaited<ReturnType<typeof staffUser>>;
      let unscoped: Awaited<ReturnType<typeof staffUser>>;

      const call = (
        method: "post" | "delete",
        path: string,
        staff: { headers: object },
        body?: object,
      ) =>
        method === "post"
          ? api.post(path, body ?? {}, { headers: staff.headers, validateStatus: () => true })
          : api.delete(path, { headers: staff.headers, validateStatus: () => true });
      const stockAt = async (location: string) => {
        const [lvl] = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ inventory_item_id: item, location_id: location });
        return lvl ? Number(lvl.stocked_quantity) : null;
      };
      const denials = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "stock.location_denied" });

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        const locations = container.resolve(Modules.STOCK_LOCATION);
        const [first] = await locations.listStockLocations({ id: seeded.locationIds[0]! });
        own = { id: first!.id, name: first!.name };
        const created = await locations.createStockLocations({ name: "Second warehouse" });
        other = { id: created.id, name: created.name };

        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Camera with stock in two places",
                status: ProductStatus.PUBLISHED,
                shipping_profile_id: profile!.id,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: SKU,
                    options: { Default: "Default" },
                    manage_inventory: true,
                    prices: [{ currency_code: "bdt", amount: 2500 }],
                  },
                ],
              },
            ],
          },
        });
        const inventory = container.resolve(Modules.INVENTORY);
        const [inv] = await inventory.listInventoryItems({ sku: SKU });
        item = inv!.id;
        const [a, b] = await inventory.createInventoryLevels([
          { inventory_item_id: item, location_id: own.id, stocked_quantity: 5 },
          { inventory_item_id: item, location_id: other.id, stocked_quantity: 5 },
        ]);
        level = { own: a!.id, other: b!.id };

        scoped = await staffUser(container, "warehouse_stock");
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserRole(scoped.user.id, "warehouse_stock", own.id);
        unscoped = await staffUser(container, "warehouse_stock");
      });

      it("refuses every write that names another location: 403, an audit row, nothing changes", async () => {
        const path = `/admin/inventory-items/${item}`;
        const row = (location_id: string) => ({
          inventory_item_id: item,
          location_id,
          stocked_quantity: 9,
        });
        const refused: [string, "post" | "delete", string, object?][] = [
          [
            "update a level (path)",
            "post",
            `${path}/location-levels/${other.id}`,
            { stocked_quantity: 9 },
          ],
          ["delete a level (path)", "delete", `${path}/location-levels/${other.id}`],
          [
            "create a level (body)",
            "post",
            `${path}/location-levels`,
            { location_id: other.id, stocked_quantity: 9 },
          ],
          [
            "item batch: create",
            "post",
            `${path}/location-levels/batch`,
            { create: [{ location_id: other.id, stocked_quantity: 9 }] },
          ],
          [
            "item batch: update",
            "post",
            `${path}/location-levels/batch`,
            { update: [{ location_id: other.id, stocked_quantity: 9 }] },
          ],
          [
            "item batch: delete by level id",
            "post",
            `${path}/location-levels/batch`,
            { delete: [level.other] },
          ],
          [
            "batch: create",
            "post",
            "/admin/inventory-items/location-levels/batch",
            { create: [row(other.id)] },
          ],
          [
            "batch: update, mixed with own",
            "post",
            "/admin/inventory-items/location-levels/batch",
            { update: [row(own.id), row(other.id)] },
          ],
          [
            "batch: delete by level id",
            "post",
            "/admin/inventory-items/location-levels/batch",
            { delete: [level.other] },
          ],
          [
            "batch: unknown level id",
            "post",
            "/admin/inventory-items/location-levels/batch",
            { delete: ["ilev_does_not_exist"] },
          ],
          [
            "new item with a level",
            "post",
            "/admin/inventory-items",
            { sku: "LOC-NEW", location_levels: [{ location_id: other.id, stocked_quantity: 1 }] },
          ],
          [
            "stock count dry run",
            "post",
            "/admin/stock-count/preview",
            { csv: `sku,location,quantity\n${SKU},${other.name},9\n` },
          ],
          // Security review of PR 1550:
          ["delete the item (removes its stock everywhere)", "delete", path],
          // The router decodes %5F to "_": the same item, so the same check (re-review of PR 1550).
          [
            "delete the item, id percent-encoded",
            "delete",
            `/admin/inventory-items/${item.replace("_", "%5F")}`,
          ],
          [
            "item batch: update aimed at a foreign level by id",
            "post",
            `${path}/location-levels/batch`,
            { update: [{ id: level.other, location_id: own.id, stocked_quantity: 9 }] },
          ],
          [
            "batch: update aimed at a foreign level by id",
            "post",
            "/admin/inventory-items/location-levels/batch",
            { update: [{ id: level.other, ...row(own.id) }] },
          ],
          [
            "stock count dry run the preview cannot read",
            "post",
            "/admin/stock-count/preview",
            { csv: "nothing to count" },
          ],
        ];
        const statuses: Record<string, number> = {};
        for (const [name, method, url, body] of refused) {
          statuses[name] = (await call(method, url, scoped, body)).status;
        }
        expect(statuses).toEqual(Object.fromEntries(refused.map(([name]) => [name, 403])));

        // Apply: a token from an Owner's preview does not help.
        const csv = `sku,location,quantity\n${SKU},${other.name},9\n`;
        const owner = await staffUser(getContainer(), "owner");
        const { data } = await call("post", "/admin/stock-count/preview", owner, { csv });
        expect(
          (await call("post", "/admin/stock-count/apply", scoped, { csv, token: data.token }))
            .status,
        ).toBe(403);

        expect(await stockAt(other.id)).toBe(5);
        expect(await stockAt(own.id)).toBe(5);
        const entries = await denials();
        expect(entries).toHaveLength(refused.length + 1);
        expect(entries.every((e) => e.actor_user_id === scoped.user.id)).toBe(true);
        expect(entries.every((e) => e.entity_id === own.id)).toBe(true);
        // The encoded request reached the server as sent (%5F, not re-encoded to %255F), and its
        // item was found (unknown: false): the decoded id's other-location stock refused it, not a
        // missing item (issue 1561).
        const encoded = entries.find(
          (e) =>
            (e.after as { path?: string } | null)?.path ===
            `/admin/inventory-items/${item.replace("_", "%5F")}`,
        );
        expect(encoded).toBeDefined();
        expect(encoded!.after).toMatchObject({
          unknown: false,
          locations: expect.arrayContaining([other.id]),
        });
      });

      it("a stock count with a name two locations share: the clear text, no denial, nothing changes (issue 1813)", async () => {
        await getContainer()
          .resolve(Modules.STOCK_LOCATION)
          .createStockLocations({ name: own.name.toUpperCase() });
        const csv = `sku,location,quantity\n${SKU},${own.name},9\n`;
        for (const [path, more] of [
          ["preview", {}],
          ["apply", { token: "0".repeat(64) }],
        ] as const) {
          const res = await call("post", `/admin/stock-count/${path}`, scoped, { csv, ...more });
          expect([path, res.status, res.data.message]).toEqual([
            path,
            400,
            ambiguousLocationMessage(2, own.name),
          ]);
        }
        expect(await denials()).toHaveLength(0);
        expect(await stockAt(own.id)).toBe(5);

        // By ID their own location works; another one stays refused, also next to a shared name.
        const byId = `sku,location,quantity\n${SKU},${own.id},9\n`;
        expect(
          (await call("post", "/admin/stock-count/preview", scoped, { csv: byId })).status,
        ).toBe(200);
        const foreign = `sku,location,quantity\n${SKU},${other.id},9\n`;
        expect(
          (await call("post", "/admin/stock-count/preview", scoped, { csv: foreign })).status,
        ).toBe(403);
        expect(await denials()).toHaveLength(1);

        // A shared name next to a row for another location: the same answer, and it is logged.
        const mixed = await call("post", "/admin/stock-count/preview", scoped, {
          csv: `sku,location,quantity\n${SKU},${other.id},9\n${SKU},${own.name},9\n`,
        });
        expect([mixed.status, mixed.data.message]).toEqual([
          400,
          ambiguousLocationMessage(3, own.name),
        ]);
        const logged = await denials();
        expect(logged).toHaveLength(2);
        expect(logged.filter((e) => (e.after as { unknown?: boolean }).unknown)).toMatchObject([
          { entity_id: own.id, after: { locations: [other.id], unknown: true } },
        ]);
        // Without stock.edit the answer is the usual one.
        const writer = await staffUser(getContainer(), "writer");
        expect((await call("post", "/admin/stock-count/preview", writer, { csv })).status).toBe(
          403,
        );
      });

      it("allows the same writes at their own location, without an audit denial", async () => {
        const path = `/admin/inventory-items/${item}`;
        expect(
          (await call("post", `${path}/location-levels/${own.id}`, scoped, { stocked_quantity: 6 }))
            .status,
        ).toBe(200);
        expect(await stockAt(own.id)).toBe(6);
        expect(
          (
            await call("post", `${path}/location-levels/batch`, scoped, {
              update: [{ location_id: own.id, stocked_quantity: 7 }],
            })
          ).status,
        ).toBe(200);
        expect(await stockAt(own.id)).toBe(7);
        expect(
          (
            await call("post", "/admin/inventory-items/location-levels/batch", scoped, {
              update: [{ inventory_item_id: item, location_id: own.id, stocked_quantity: 8 }],
            })
          ).status,
        ).toBe(200);
        expect(await stockAt(own.id)).toBe(8);

        const csv = `sku,location,quantity\n${SKU},${own.name},11\n`;
        const preview = await call("post", "/admin/stock-count/preview", scoped, { csv });
        expect(preview.status).toBe(200);
        const apply = await call("post", "/admin/stock-count/apply", scoped, {
          csv,
          token: preview.data.token,
        });
        expect(apply.status).toBe(200);
        expect(await stockAt(own.id)).toBe(11);

        // Medusa removes a level only when it holds no stock (or with force).
        expect(
          (await call("post", `${path}/location-levels/${own.id}`, scoped, { stocked_quantity: 0 }))
            .status,
        ).toBe(200);
        expect((await call("delete", `${path}/location-levels/${own.id}`, scoped)).status).toBe(
          200,
        );
        expect(await stockAt(own.id)).toBeNull();
        expect(await stockAt(other.id)).toBe(5);

        // An item stocked only at their own location can be deleted.
        const inventory = getContainer().resolve(Modules.INVENTORY);
        const [mine] = await inventory.createInventoryItems([{ sku: "LOC-OWN-ONLY" }]);
        await inventory.createInventoryLevels([
          { inventory_item_id: mine!.id, location_id: own.id, stocked_quantity: 0 },
        ]);
        expect((await call("delete", `/admin/inventory-items/${mine!.id}`, scoped)).status).toBe(
          200,
        );
        expect(await inventory.listInventoryItems({ id: mine!.id })).toHaveLength(0);
        expect(await denials()).toHaveLength(0);
      });

      it("unscoped staff with stock.edit keep full access to every location", async () => {
        const path = `/admin/inventory-items/${item}`;
        expect(
          (
            await call("post", `${path}/location-levels/${other.id}`, unscoped, {
              stocked_quantity: 3,
            })
          ).status,
        ).toBe(200);
        expect(await stockAt(other.id)).toBe(3);
        expect(
          (
            await call("post", "/admin/inventory-items/location-levels/batch", unscoped, {
              delete: [level.other],
              force: true,
            })
          ).status,
        ).toBe(200);
        expect(await stockAt(other.id)).toBeNull();
        // A sheet the preview cannot read: the route's own answer, not a location refusal.
        expect(
          (await call("post", "/admin/stock-count/preview", unscoped, { csv: "nothing to count" }))
            .status,
        ).toBe(400);
        expect(await denials()).toHaveLength(0);
      });
    });
  },
});
