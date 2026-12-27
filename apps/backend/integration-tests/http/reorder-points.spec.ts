import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import {
  createProductsWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
} from "@medusajs/medusa/core-flows";
import reorderReportJob from "../../src/jobs/reorder-report";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import {
  REORDER_REPORT_KEY,
  REORDER_REPORT_MAX,
  runReorderReport,
} from "../../src/lib/reorder-points";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { REORDER_POINT_MODULE } from "../../src/modules/reorder-point";
import type ReorderPointModuleService from "../../src/modules/reorder-point/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
type Headers = Record<string, string>;

// Reorder points (issue 316): saved per variant and location (or over all locations), read
// with `stock.view`, written with `stock.edit` (staff limited to a location: their own only),
// audited; they drive the "Reorder" flag and the low filter of Stock by location (issue 315), never
// its status (the shop's stock state, issue 1676), and the daily reorder list.

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("reorder points (issue 316)", () => {
      let own: string;
      let other: string;
      let variants: Record<string, string>;
      let productId: string;
      let owner: Headers;
      let viewer: Headers;
      let writer: Headers;
      let scoped: Headers;

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        own = seeded.locationIds[0]!;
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
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              product("Alpha camera", "ROP-A"), // 10 here + 5 there
              product("Bravo camera", "ROP-B"), // 0 here + 6 there
              product("Charlie recorder", "ROP-C"), // 2 here: low for the shop (level 4)
              product("Delta cable", "ROP-D", false), // stock not tracked
            ],
          },
        });
        variants = Object.fromEntries(result.flatMap((p) => p.variants.map((v) => [v.sku!, v.id])));
        productId = result[0]!.id;
        const inventory = container.resolve(Modules.INVENTORY);
        const items = Object.fromEntries(
          (await inventory.listInventoryItems({ sku: ["ROP-A", "ROP-B", "ROP-C"] })).map((i) => [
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
          level("ROP-A", own, 10),
          level("ROP-A", other, 5),
          level("ROP-B", own, 0),
          level("ROP-B", other, 6),
          level("ROP-C", own, 2),
        ]);

        owner = (await staffUser(container, "owner")).headers;
        viewer = (await staffUser(container, "sales_showroom")).headers; // stock.view only
        writer = (await staffUser(container, "writer")).headers; // no stock key
        const limited = await staffUser(container, "warehouse_stock");
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserRole(limited.user.id, "warehouse_stock", own);
        scoped = limited.headers;
      });

      const set = (
        sku: string,
        location_id: string | null,
        quantity: number | null,
        headers = owner,
      ) =>
        api.post(
          "/admin/reorder-points",
          { variant_id: variants[sku], location_id, quantity },
          { headers, ...ok },
        );
      const list = async (query = "", headers = owner) =>
        (await api.get(`/admin/reorder-points${query}`, { headers, ...ok })).data as {
          reorder_points: { variant_id: string; location_id: string | null; quantity: number }[];
          count: number;
        };
      const audit = (action: string) =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action });
      type MatrixRow = {
        sku: string;
        status: string;
        reorder_at: number | null;
        reorder_at_by_location: Record<string, number>;
        reorder_reached: (string | null)[];
      };
      const matrix = async (query = "", headers = owner) =>
        (await api.get(`/admin/stock-by-location${query}`, { headers, ...ok })).data
          .rows as MatrixRow[];

      it("reading needs stock.view, writing stock.edit", async () => {
        expect((await api.get("/admin/reorder-points", ok)).status).toBe(401);
        for (const path of [
          "/admin/reorder-points",
          "/admin/reorder-points/report",
          `/admin/products/${productId}/reorder-points`,
        ]) {
          expect([path, (await api.get(path, { headers: writer, ...ok })).status]).toEqual([
            path,
            403,
          ]);
          expect([path, (await api.get(path, { headers: viewer, ...ok })).status]).toEqual([
            path,
            200,
          ]);
        }
        expect((await set("ROP-A", null, 5, writer)).status).toBe(403);
        expect((await set("ROP-A", null, 5, viewer)).status).toBe(403);
        expect((await list()).count).toBe(0);
        expect(await audit("reorder_point.set")).toHaveLength(0);
      });

      it("a point is set, changed and cleared, per location or over all; each change is audited once", async () => {
        const first = await set("ROP-A", null, 5);
        expect(first.status).toBe(200);
        expect(first.data.reorder_point).toEqual({
          variant_id: variants["ROP-A"],
          location_id: null,
          quantity: 5,
        });
        expect((await set("ROP-A", other, 2)).status).toBe(200);
        expect((await set("ROP-A", null, 8)).status).toBe(200); // changes the same row
        expect((await set("ROP-A", null, 8)).status).toBe(200); // no change: not audited again
        expect((await set("ROP-C", own, 0)).status).toBe(200);

        const all = await list();
        expect(all.count).toBe(3);
        const mine = await list(`?variant_id=${variants["ROP-A"]}`);
        expect(
          mine.reorder_points
            .map((p) => [p.location_id, p.quantity])
            .sort((a, b) => Number(a[1]) - Number(b[1])),
        ).toEqual([
          [other, 2],
          [null, 8],
        ]);

        const sets = await audit("reorder_point.set");
        expect(sets).toHaveLength(4);
        const change = sets.find((e) => (e.before as { quantity: number | null }).quantity === 5);
        expect(change).toMatchObject({
          entity_type: "reorder_point",
          entity_id: `${variants["ROP-A"]}:all`,
          before: { quantity: 5 },
          after: { quantity: 8, variant_id: variants["ROP-A"], location_id: null },
        });
        expect(sets.map((e) => e.entity_id)).toContain(`${variants["ROP-A"]}:${other}`);

        expect((await set("ROP-A", null, null)).data.reorder_point.quantity).toBeNull();
        expect((await set("ROP-A", null, null)).status).toBe(200); // nothing to clear: no entry
        expect((await list(`?variant_id=${variants["ROP-A"]}`)).count).toBe(1);
        const clears = await audit("reorder_point.clear");
        expect(clears).toHaveLength(1);
        expect(clears[0]).toMatchObject({ before: { quantity: 8 }, after: { quantity: null } });
      });

      it("refuses bad input, an unknown or untracked product and an unknown location", async () => {
        const post = (body: unknown) =>
          api.post("/admin/reorder-points", body, { headers: owner, ...ok });
        const v = variants["ROP-A"];
        for (const body of [
          { variant_id: v, location_id: null, quantity: -1 },
          { variant_id: v, location_id: null, quantity: 1.5 },
          { variant_id: v, location_id: null, quantity: 1_000_001 },
          { variant_id: v, location_id: null, quantity: "5" },
          { variant_id: v, quantity: 5 }, // location_id must be said: null or an id
          { variant_id: v, location_id: null },
          { variant_id: v, location_id: null, quantity: 5, note: "x" },
          { location_id: null, quantity: 5 },
        ]) {
          expect([body, (await post(body)).status]).toEqual([body, 400]);
        }
        expect(
          (await post({ variant_id: "variant_nope", location_id: null, quantity: 5 })).status,
        ).toBe(404);
        expect((await set("ROP-D", null, 5)).status).toBe(400);
        expect((await set("ROP-A", "sloc_nope", 5)).status).toBe(400);
        for (const bad of ["?limit=0", "?limit=501", "?offset=-1"]) {
          expect(
            (await api.get(`/admin/reorder-points${bad}`, { headers: owner, ...ok })).status,
          ).toBe(400);
        }
        expect((await list()).count).toBe(0);
      });

      it("staff limited to a location set their own location's point only", async () => {
        expect((await set("ROP-A", other, 3, scoped)).status).toBe(403);
        expect((await set("ROP-A", null, 3, scoped)).status).toBe(403);
        expect((await list()).count).toBe(0);
        expect((await set("ROP-A", own, 3, scoped)).status).toBe(200);
        expect((await list()).reorder_points).toMatchObject([{ location_id: own, quantity: 3 }]);
        expect((await set("ROP-A", own, null, scoped)).status).toBe(200);

        const widget = async (headers: Headers) =>
          (await api.get(`/admin/products/${productId}/reorder-points`, { headers, ...ok })).data;
        const editable = (body: { locations: { id: string; editable: boolean }[] }) =>
          Object.fromEntries(body.locations.map((l) => [l.id, l.editable]));
        const mine = await widget(scoped);
        expect(mine.all_locations_editable).toBe(false);
        expect(editable(mine)).toEqual({ [own]: true, [other]: false });
        const boss = await widget(owner);
        expect(boss.all_locations_editable).toBe(true);
        expect(editable(boss)).toEqual({ [own]: true, [other]: true });
        expect(boss.variants).toEqual([{ id: variants["ROP-A"], title: "Default", sku: "ROP-A" }]);
        const read = await widget(viewer);
        expect(read.all_locations_editable).toBe(false);
        expect(editable(read)).toEqual({ [own]: false, [other]: false });
      });

      it("a point that cannot be audited is not saved (fail-closed)", async () => {
        await set("ROP-A", null, 5);
        const log = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const spy = jest.spyOn(log, "createAuditEntries").mockRejectedValue(new Error("db down"));
        try {
          expect((await set("ROP-A", null, 9)).status).toBe(500); // change: put back to 5
          expect((await set("ROP-A", null, null)).status).toBe(500); // clear: put back
          expect((await set("ROP-B", own, 1)).status).toBe(500); // new: removed again
        } finally {
          spy.mockRestore();
        }
        expect((await list()).reorder_points).toMatchObject([
          { variant_id: variants["ROP-A"], location_id: null, quantity: 5 },
        ]);
      });

      it("two saves of one point at once leave one row", async () => {
        const results = await Promise.all([1, 2, 3, 4].map((n) => set("ROP-A", own, n)));
        expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
        const rows = await getContainer()
          .resolve<ReorderPointModuleService>(REORDER_POINT_MODULE)
          .listReorderPoints({ variant_id: variants["ROP-A"] });
        expect(rows).toHaveLength(1);
      });

      it("Stock by location: the Reorder at column and flag; the status stays the shop's; the low filter keeps both (issue 1676)", async () => {
        // No points yet: the shop's rule (low below 4). Charlie has 2.
        expect((await matrix()).map((r) => [r.sku, r.status, r.reorder_at])).toEqual([
          ["ROP-A", "in", null],
          ["ROP-B", "in", null],
          ["ROP-C", "low", null],
        ]);
        await set("ROP-A", null, 15); // 15 can be sold: at the point
        await set("ROP-B", own, 0); // nothing here, though 6 there
        await set("ROP-B", other, 5); // 6 there: above
        await set("ROP-C", null, 1); // 2 can be sold: above its own point, still low for the shop
        expect(await matrix()).toMatchObject([
          {
            sku: "ROP-A",
            status: "in",
            reorder_at: 15,
            reorder_at_by_location: {},
            reorder_reached: [null],
          },
          {
            sku: "ROP-B",
            status: "in",
            reorder_at: null,
            reorder_at_by_location: { [own]: 0, [other]: 5 },
            reorder_reached: [own],
          },
          { sku: "ROP-C", status: "low", reorder_at: 1, reorder_reached: [] },
        ]);
        const low = async () => (await matrix("?low=true")).map((r) => r.sku);
        expect(await low()).toEqual(["ROP-A", "ROP-B", "ROP-C"]);
        await set("ROP-A", null, 14);
        expect(await low()).toEqual(["ROP-B", "ROP-C"]);

        // The issue's example: shop level 4, reorder point 2, 3 in stock. The shop, the Products
        // overview and Stock by location all say low, and nothing is to be reordered yet.
        const [item] = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryItems({ sku: "ROP-C" });
        const stock = await api.post(
          `/admin/inventory-items/${item!.id}/location-levels/${own}`,
          { stocked_quantity: 3 },
          { headers: owner, ...ok },
        );
        expect(stock.status).toBe(200);
        await set("ROP-C", null, 2);
        expect((await matrix("?q=ROP-C"))[0]).toMatchObject({ status: "low", reorder_reached: [] });
        const overview = await api.get("/admin/products-overview?tab=low_stock", {
          headers: owner,
          ...ok,
        });
        expect(overview.data.products.map((p: { title: string }) => p.title)).toEqual([
          "Charlie recorder",
        ]);
      });

      it("the points of a deleted variant, product or stock location are removed", async () => {
        await set("ROP-A", null, 5);
        await set("ROP-A", other, 2);
        await set("ROP-B", other, 3);
        await set("ROP-C", own, 1);
        const left = async () =>
          (await list()).reorder_points
            .map(
              (p) =>
                `${skuOf(p.variant_id)}@${p.location_id === other ? "other" : (p.location_id ?? "all")}`,
            )
            .sort();
        const skuOf = (id: string) => Object.entries(variants).find(([, v]) => v === id)![0];
        const gone = async (expected: string[]) => {
          for (let i = 0; i < 50; i++) {
            if (JSON.stringify(await left()) === JSON.stringify(expected)) return;
            await new Promise((r) => setTimeout(r, 100));
          }
          expect(await left()).toEqual(expected);
        };

        // A stock location: its points go, the others stay. It must be empty first (issue 2027).
        const del = (path: string) => api.delete(path, { headers: owner, ...ok });
        const inventory = getContainer().resolve(Modules.INVENTORY);
        const levels = await inventory.listInventoryLevels({ location_id: other });
        await inventory.updateInventoryLevels(
          levels.map(({ inventory_item_id }) => ({
            inventory_item_id,
            location_id: other,
            stocked_quantity: 0,
          })),
        );
        expect((await del(`/admin/stock-locations/${other}`)).status).toBe(200);
        await gone(["ROP-A@all", `ROP-C@${own}`]);

        // A variant.
        const cId = (
          await getContainer()
            .resolve(Modules.PRODUCT)
            .listProductVariants({ id: variants["ROP-C"]! }, { select: ["product_id"] })
        )[0]!.product_id;
        expect((await del(`/admin/products/${cId}/variants/${variants["ROP-C"]}`)).status).toBe(
          200,
        );
        await gone(["ROP-A@all"]);

        // A whole product.
        expect((await del(`/admin/products/${productId}`)).status).toBe(200);
        await gone([]);
        // Soft-deleted, and the pair can be used again (the unique indexes skip deleted rows).
        const all = await getContainer()
          .resolve<ReorderPointModuleService>(REORDER_POINT_MODULE)
          .listReorderPoints({}, { withDeleted: true });
        expect(all).toHaveLength(4);
        expect(all.every((r) => r.deleted_at)).toBe(true);
      });

      it("the daily job stores the list of reached points; a second run stores the same list", async () => {
        const report = async (headers = owner) =>
          (await api.get("/admin/reorder-points/report", { headers, ...ok })).data as {
            generated_at: string | null;
            count: number;
            items: Record<string, unknown>[];
          };
        expect(await report()).toEqual({ generated_at: null, count: 0, items: [] });

        await set("ROP-A", null, 20); // 15 can be sold: reached
        await set("ROP-A", own, 3); // 10 here: not reached
        await set("ROP-B", own, 0); // 0 here: reached
        await set("ROP-C", null, 1); // 2: not reached
        const container = getContainer();
        await reorderReportJob(container);
        const first = await report();
        expect(first.generated_at).toEqual(expect.any(String));
        expect(first.count).toBe(2);
        expect(first.items).toEqual([
          {
            variant_id: variants["ROP-A"],
            product_id: productId,
            product_title: "Alpha camera",
            variant_title: null,
            sku: "ROP-A",
            location_id: null,
            available: 15,
            reorder_at: 20,
          },
          expect.objectContaining({ sku: "ROP-B", location_id: own, available: 0, reorder_at: 0 }),
        ]);

        // Run again on the same stock: the same list, still one stored row.
        await reorderReportJob(container);
        const second = await report();
        expect(second.items).toEqual(first.items);
        expect(second.count).toBe(2);
        const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        expect(await settings.listShopSettings({ key: REORDER_REPORT_KEY })).toHaveLength(1);

        // Staff limited to a location: their own location's lines only.
        const mine = await report(scoped);
        expect(mine.count).toBe(1);
        expect(mine.items).toMatchObject([{ sku: "ROP-B", location_id: own }]);

        // A point is lowered: the next run drops its line (the list is replaced, not merged).
        await set("ROP-A", null, 10);
        const third = await runReorderReport(container, new Date("2026-12-25T00:00:00Z"));
        expect(third.items.map((i) => i.sku)).toEqual(["ROP-B"]);
        expect(await report()).toMatchObject({
          generated_at: "2026-12-25T00:00:00.000Z",
          count: 1,
        });
      });

      it("a branch's list and count are its own, however long the others' lists are (issue 1736)", async () => {
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        const line = (location_id: string | null, n: number) => ({ location_id, sku: `S${n}` });
        const others = Array.from({ length: REORDER_REPORT_MAX }, (_, n) => line(other, n));
        const report = async (headers = owner) =>
          (await api.get("/admin/reorder-points/report", { headers, ...ok })).data as {
            count: number;
            items: { sku: string }[];
          };
        const row = await settings.createShopSettings({
          key: REORDER_REPORT_KEY,
          value: {
            generated_at: "2026-12-25T00:00:00.000Z",
            count: 1300,
            counts: { [other]: 700, [own]: 600 },
            items: [...others, line(own, 900), line(own, 901)],
          },
        });
        const mine = await report(scoped);
        expect(mine.count).toBe(600);
        expect(mine.items.map((i) => i.sku)).toEqual(["S900", "S901"]);
        const all = await report();
        expect(all.count).toBe(1300);
        expect(all.items).toHaveLength(REORDER_REPORT_MAX);
        expect(all).not.toHaveProperty("counts");

        // A list the job stored before the counts existed still reads.
        await settings.deleteShopSettings(row.id);
        await settings.createShopSettings({
          key: REORDER_REPORT_KEY,
          value: {
            generated_at: "2026-12-25T00:00:00.000Z",
            count: 2,
            items: [line(other, 1), line(own, 2)],
          },
        });
        expect(await report(scoped)).toMatchObject({ count: 1, items: [{ sku: "S2" }] });
        // The job's own counts add up.
        await set("ROP-B", own, 0);
        await runReorderReport(getContainer());
        expect((await report(scoped)).count).toBe(1);
      });

      it("a variant removed through a product update loses its points at the next daily run (issue 1736)", async () => {
        const container = getContainer();
        const [profile] = await container
          .resolve(Modules.FULFILLMENT)
          .listShippingProfiles({ type: "default" });
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Echo camera",
                status: ProductStatus.PUBLISHED,
                shipping_profile_id: profile!.id,
                options: [{ title: "Lens", values: ["2.8", "4"] }],
                variants: ["2.8", "4"].map((lens) => ({
                  title: lens,
                  sku: `ROP-E${lens}`,
                  options: { Lens: lens },
                  manage_inventory: true,
                  prices: [{ currency_code: "bdt", amount: 2500 }],
                })),
              },
            ],
          },
        });
        const [keep, drop] = ["ROP-E2.8", "ROP-E4"].map(
          (sku) => result[0]!.variants.find((v) => v.sku === sku)!.id,
        );
        variants = { keep: keep!, drop: drop! };
        await set("keep", null, 5);
        await set("drop", null, 4);
        expect((await list()).count).toBe(2);
        const removed = await api.post(
          `/admin/products/${result[0]!.id}`,
          { variants: [{ id: keep }] },
          { headers: owner, ...ok },
        );
        expect(removed.status).toBe(200);
        // Medusa sends no variant event for this: the daily job clears the point.
        await reorderReportJob(container);
        expect((await list()).reorder_points).toMatchObject([{ variant_id: keep }]);
      });
    });
  },
});
