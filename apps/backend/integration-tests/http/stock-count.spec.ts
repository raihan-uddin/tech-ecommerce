import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const SKUS = ["CAM-1", "CAM-2", "CAM-3", "SVC-1"];

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("stock count upload (#318)", () => {
      let seeded: SeedStoreResult;
      let location: string;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      const items: Record<string, string> = {};

      const call = (path: string, body: object, staff = owner) =>
        api.post(`/admin/stock-count/${path}`, body, {
          headers: staff.headers,
          validateStatus: () => true,
        });
      const stock = async () => {
        const levels = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ location_id: seeded.locationIds[0]! });
        return Object.fromEntries(
          Object.entries(items).map(([sku, id]) => [
            sku,
            Number(levels.find((l) => l.inventory_item_id === id)?.stocked_quantity ?? -1),
          ]),
        );
      };
      const audit = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "stock.count" }, { order: { created_at: "ASC" } });

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        owner = await staffUser(container, "owner");
        const [loc] = await container
          .resolve(Modules.STOCK_LOCATION)
          .listStockLocations({ id: seeded.locationIds[0]! });
        location = loc!.name;
        // CAM-1..3 have tracked stock; SVC-1 (a service) has none.
        await createProductsWorkflow(container).run({
          input: {
            products: SKUS.map((sku) => ({
              title: `Product ${sku}`,
              status: ProductStatus.PUBLISHED,
              options: [{ title: "Default", values: ["Default"] }],
              sales_channels: [{ id: seeded.salesChannelId }],
              variants: [
                {
                  title: "Default",
                  sku,
                  options: { Default: "Default" },
                  manage_inventory: sku.startsWith("CAM"),
                  prices: [{ currency_code: "bdt", amount: 1000 }],
                },
              ],
            })),
          },
        });
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product_variant",
          fields: ["sku", "inventory_items.inventory_item_id"],
          filters: { sku: SKUS },
        });
        for (const v of data as { sku: string; inventory_items: { inventory_item_id: string }[] }[])
          if (v.inventory_items[0]) items[v.sku] = v.inventory_items[0].inventory_item_id;
        // CAM-1 has 5 in the showroom, CAM-2 has 2; CAM-3 has no level yet.
        await container.resolve(Modules.INVENTORY).createInventoryLevels(
          [
            ["CAM-1", 5],
            ["CAM-2", 2],
          ].map(([sku, qty]) => ({
            inventory_item_id: items[sku as string]!,
            location_id: seeded.locationIds[0]!,
            stocked_quantity: qty as number,
          })),
        );
      });

      it("only roles with stock.edit: Owner, Manager and Warehouse / Stock", async () => {
        const container = getContainer();
        const csv = "sku,quantity\nCAM-1,5\n";
        for (const [role, status] of [
          ["manager", 200],
          ["warehouse_stock", 200],
          ["order_manager", 403],
          ["sales_showroom", 403],
          ["accounts", 403],
          ["content_seo", 403],
          ["support_readonly", 403],
        ] as const) {
          const staff = await staffUser(container, role);
          const preview = await call("preview", { csv }, staff);
          expect([role, preview.status]).toEqual([role, status]);
          const apply = await call(
            "apply",
            { csv, token: preview.data.token ?? "0".repeat(64) },
            staff,
          );
          expect([role, apply.status]).toEqual([role, status]);
          const template = await api.get("/admin/stock-count/template", {
            headers: staff.headers,
            validateStatus: () => true,
          });
          expect([role, template.status]).toEqual([role, status]);
        }
      });

      it("template: one row per tracked product, quantity empty (blind count)", async () => {
        const res = await api.get("/admin/stock-count/template", { headers: owner.headers });
        expect(res.data.csv).toBe(
          [
            "sku,location,quantity,name",
            `CAM-1,${location},,Product CAM-1`,
            `CAM-2,${location},,Product CAM-2`,
            `CAM-3,${location},,Product CAM-3`,
            "",
          ].join("\n"),
        );
      });

      it("preview: the diff and the rejected rows with reasons; nothing changes", async () => {
        const csv = [
          "SKU,Location,Counted qty,Name",
          `CAM-1,${location},8,ignored`, // 5 → 8
          "CAM-2,,2,", // same as now: unchanged (location may be blank with one location)
          "CAM-3,,,", // blank quantity: not counted
          "NOPE-9,,4,",
          "CAM-3,Elsewhere,1,",
          "SVC-1,,3,",
          "CAM-3,,-1,",
        ].join("\r\n");
        const res = await call("preview", { csv: `\uFEFF${csv}` });
        expect(res.status).toBe(200);
        expect(res.data).toMatchObject({
          locations: [location],
          unchanged: 1,
          changes: [{ line: 2, sku: "CAM-1", title: "Product CAM-1", location, from: 5, to: 8 }],
          issues: [
            { line: 5, sku: "NOPE-9", problem: "unknown_sku", value: "4" },
            { line: 6, sku: "CAM-3", problem: "wrong_location", value: "Elsewhere" },
            { line: 7, sku: "SVC-1", problem: "stock_not_tracked", value: "3" },
            { line: 8, sku: "CAM-3", problem: "negative", value: "-1" },
          ],
        });
        expect(await stock()).toEqual({ "CAM-1": 5, "CAM-2": 2, "CAM-3": -1 });
        expect(await audit()).toHaveLength(0);

        for (const bad of ["", "name,qty\nx,1\n"]) {
          expect((await call("preview", { csv: bad })).status).toBe(400);
        }
      });

      it("apply: valid rows set through the inventory module, audited per level with the batch id; idempotent", async () => {
        const csv = `sku,location,quantity\nCAM-1,${location},0\nCAM-2,,7\nCAM-3,,4\nCAM-2x,,1\nCAM-1b,,2.5\n`;
        const preview = await call("preview", { csv });
        expect(preview.data.changes).toHaveLength(3);

        const res = await call("apply", { csv, token: preview.data.token });
        expect(res.status).toBe(200);
        expect(res.data).toMatchObject({ updated: 3, unchanged: 0 });
        expect(res.data.batch_id).toMatch(/^count_/);
        expect(res.data.issues.map((i: { problem: string }) => i.problem)).toEqual([
          "unknown_sku",
          "unknown_sku",
        ]);
        expect(await stock()).toEqual({ "CAM-1": 0, "CAM-2": 7, "CAM-3": 4 });

        const entries = await audit();
        expect(entries).toHaveLength(3);
        for (const e of entries) {
          expect(e).toMatchObject({
            actor_user_id: owner.user.id,
            actor_role: "owner",
            entity_type: "stock_count",
            entity_id: res.data.batch_id,
          });
        }
        expect(
          entries.map((e) => [
            (e.after as { sku: string }).sku,
            (e.before as { stocked_quantity: number }).stocked_quantity,
            (e.after as { stocked_quantity: number }).stocked_quantity,
          ]),
        ).toEqual(
          expect.arrayContaining([
            ["CAM-1", 5, 0],
            ["CAM-2", 2, 7],
            ["CAM-3", 0, 4],
          ]),
        );

        // The storefront shows the new states (never the count).
        const list = await api.get("/store/products?fields=+variants.sku", {
          headers: { "x-publishable-api-key": seeded.publishableKey },
        });
        const states = Object.fromEntries(
          list.data.products.map((p: { variants: { sku: string }[]; stock_state: string }) => [
            p.variants[0]!.sku,
            p.stock_state,
          ]),
        );
        expect(states).toMatchObject({ "CAM-1": "out", "CAM-2": "in", "CAM-3": "in" });

        // The same sheet again: the old token no longer matches, and a new preview has no changes.
        expect((await call("apply", { csv, token: preview.data.token })).status).toBe(409);
        const again = await call("preview", { csv });
        expect(again.data).toMatchObject({ changes: [], unchanged: 3 });
        const second = await call("apply", { csv, token: again.data.token });
        expect(second.data).toMatchObject({ batch_id: null, updated: 0, unchanged: 3 });
        expect(await audit()).toHaveLength(3);
        expect(await stock()).toEqual({ "CAM-1": 0, "CAM-2": 7, "CAM-3": 4 });
      });

      it("apply: stock that moved after the preview stops the apply (409), nothing is written", async () => {
        const csv = "sku,quantity\nCAM-1,9\n";
        const preview = await call("preview", { csv });
        await getContainer()
          .resolve(Modules.INVENTORY)
          .updateInventoryLevels([
            {
              inventory_item_id: items["CAM-1"]!,
              location_id: seeded.locationIds[0]!,
              stocked_quantity: 4,
            },
          ]);
        const res = await call("apply", { csv, token: preview.data.token });
        expect(res.status).toBe(409);
        expect((await stock())["CAM-1"]).toBe(4);
        expect(await audit()).toHaveLength(0);
      });
    });
  },
});
