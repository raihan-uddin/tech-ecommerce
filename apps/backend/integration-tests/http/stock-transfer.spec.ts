import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { STAFF_RBAC_MODULE } from "../../src/modules/staff-rbac";
import type StaffRbacModuleService from "../../src/modules/staff-rbac/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const ok = { validateStatus: () => true };
type Headers = Record<string, string>;

// Stock transfer (issue 317): N units of a product move from one stock location to another,
// both levels or neither; never more than can be sold at the source (stocked − reserved);
// `stock.edit`, and for staff limited to a location only out of their own; audited with both
// levels.

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("POST /admin/stock-transfers (issue 317)", () => {
      let own: string;
      let other: string;
      let third: string;
      let variants: Record<string, string>;
      let items: Record<string, string>;
      let owner: Headers;
      let viewer: Headers;
      let scoped: Headers;

      beforeEach(async () => {
        const container = getContainer();
        const seeded = await seedStore(container, client!);
        await seedRoles(container);
        own = seeded.locationIds[0]!;
        const locations = container.resolve(Modules.STOCK_LOCATION);
        other = (await locations.createStockLocations({ name: "Second warehouse" })).id;
        third = (await locations.createStockLocations({ name: "Third showroom" })).id;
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
              product("Alpha camera", "TRF-A"), // 10 here, 5 there
              product("Bravo camera", "TRF-B"), // 10 here, 4 of them reserved
              product("Delta cable", "TRF-D", false), // stock not tracked
            ],
          },
        });
        variants = Object.fromEntries(result.flatMap((p) => p.variants.map((v) => [v.sku!, v.id])));
        const inventory = container.resolve(Modules.INVENTORY);
        items = Object.fromEntries(
          (await inventory.listInventoryItems({ sku: ["TRF-A", "TRF-B"] })).map((i) => [
            i.sku!,
            i.id,
          ]),
        );
        await inventory.createInventoryLevels([
          { inventory_item_id: items["TRF-A"]!, location_id: own, stocked_quantity: 10 },
          { inventory_item_id: items["TRF-A"]!, location_id: other, stocked_quantity: 5 },
          { inventory_item_id: items["TRF-B"]!, location_id: own, stocked_quantity: 10 },
        ]);
        await inventory.createReservationItems({
          inventory_item_id: items["TRF-B"]!,
          location_id: own,
          quantity: 4,
        });

        owner = (await staffUser(container, "owner")).headers;
        viewer = (await staffUser(container, "sales_showroom")).headers; // stock.view only
        const limited = await staffUser(container, "warehouse_stock");
        await container
          .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
          .setUserRole(limited.user.id, "warehouse_stock", own);
        scoped = limited.headers;
      });

      const transfer = (
        sku: string,
        from: string,
        to: string,
        quantity: number,
        headers = owner,
        note?: string,
      ) =>
        api.post(
          "/admin/stock-transfers",
          {
            variant_id: variants[sku],
            from_location_id: from,
            to_location_id: to,
            quantity,
            ...(note === undefined ? {} : { note }),
          },
          { headers, ...ok },
        );
      /** Stocked units of a product by location. */
      const stock = async (sku: string) =>
        Object.fromEntries(
          (
            await getContainer()
              .resolve(Modules.INVENTORY)
              .listInventoryLevels({ inventory_item_id: items[sku]! })
          ).map((l) => [l.location_id, Number(l.stocked_quantity)]),
        );
      const audit = () =>
        getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({ action: "stock.transfer" });

      it("moves the units: the source goes down, the destination up, one audit entry with both levels", async () => {
        const res = await transfer("TRF-A", own, other, 4, owner, "  For the weekend sale ");
        expect(res.status).toBe(200);
        expect(res.data.transfer).toEqual({
          variant_id: variants["TRF-A"],
          inventory_item_id: items["TRF-A"],
          sku: "TRF-A",
          quantity: 4,
          from: { location_id: own, stocked_quantity: 6 },
          to: { location_id: other, stocked_quantity: 9 },
          note: "For the weekend sale",
        });
        expect(await stock("TRF-A")).toEqual({ [own]: 6, [other]: 9 });

        const entries = await audit();
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
          entity_type: "inventory_item",
          entity_id: items["TRF-A"],
          before: { from_stocked: 10, to_stocked: 5 },
          after: {
            from_stocked: 6,
            to_stocked: 9,
            quantity: 4,
            from_location_id: own,
            to_location_id: other,
            variant_id: variants["TRF-A"],
            sku: "TRF-A",
            note: "For the weekend sale",
          },
        });
        expect(entries[0]!.actor_user_id).toEqual(expect.any(String));
      });

      it("a destination without a level gets one; everything at the source can be moved", async () => {
        expect((await transfer("TRF-A", own, third, 10)).status).toBe(200);
        expect(await stock("TRF-A")).toEqual({ [own]: 0, [other]: 5, [third]: 10 });
      });

      it("refuses more than can be sold at the source: reserved units stay", async () => {
        // Alpha: 10 stocked, none reserved.
        const tooMany = await transfer("TRF-A", own, other, 11);
        expect(tooMany.status).toBe(400);
        expect(tooMany.data.message).toMatch(/Only 10 can be moved/);
        // Bravo: 10 stocked, 4 reserved: 6 can be moved, 7 cannot.
        const reserved = await transfer("TRF-B", own, other, 7);
        expect(reserved.status).toBe(400);
        expect(reserved.data.message).toMatch(/Only 6 can be moved/);
        // No stock of Bravo at the other location at all.
        expect((await transfer("TRF-B", other, own, 1)).status).toBe(400);
        expect(await stock("TRF-A")).toEqual({ [own]: 10, [other]: 5 });
        expect(await stock("TRF-B")).toEqual({ [own]: 10 });
        expect(await audit()).toHaveLength(0);

        expect((await transfer("TRF-B", own, other, 6)).status).toBe(200);
        expect(await stock("TRF-B")).toEqual({ [own]: 4, [other]: 6 });
      });

      it("refuses bad input, the same location twice, unknown ids and an untracked product", async () => {
        const post = (body: unknown) =>
          api.post("/admin/stock-transfers", body, { headers: owner, ...ok });
        const good = {
          variant_id: variants["TRF-A"],
          from_location_id: own,
          to_location_id: other,
          quantity: 1,
        };
        for (const body of [
          { ...good, quantity: 0 },
          { ...good, quantity: -1 },
          { ...good, quantity: 1.5 },
          { ...good, quantity: "1" },
          { ...good, quantity: 1_000_001 },
          { ...good, note: "x".repeat(501) },
          { ...good, extra: true },
          { ...good, variant_id: undefined },
          { ...good, to_location_id: undefined },
          { ...good, to_location_id: own }, // same location
          { ...good, to_location_id: "sloc_nope" },
          { ...good, from_location_id: "sloc_nope" },
        ]) {
          expect([body, (await post(body)).status]).toEqual([body, 400]);
        }
        expect((await post({ ...good, variant_id: "variant_nope" })).status).toBe(404);
        expect((await transfer("TRF-D", own, other, 1)).status).toBe(400);
        expect(await stock("TRF-A")).toEqual({ [own]: 10, [other]: 5 });
        expect(await audit()).toHaveLength(0);
      });

      it("needs stock.edit; staff limited to a location transfer out of their own location only", async () => {
        expect((await api.post("/admin/stock-transfers", {}, ok)).status).toBe(401);
        expect((await transfer("TRF-A", own, other, 1, viewer)).status).toBe(403);
        // Into their own location from another one: not theirs to take.
        expect((await transfer("TRF-A", other, own, 1, scoped)).status).toBe(403);
        expect((await transfer("TRF-A", other, third, 1, scoped)).status).toBe(403);
        // No source named: refused before the route's own validation.
        expect(
          (
            await api.post(
              "/admin/stock-transfers",
              { variant_id: variants["TRF-A"], to_location_id: other, quantity: 1 },
              { headers: scoped, ...ok },
            )
          ).status,
        ).toBe(403);
        expect(await stock("TRF-A")).toEqual({ [own]: 10, [other]: 5 });

        expect((await transfer("TRF-A", own, other, 2, scoped)).status).toBe(200);
        expect(await stock("TRF-A")).toEqual({ [own]: 8, [other]: 7 });
        expect(await audit()).toHaveLength(1);
      });

      it("a failure after the stock was written puts both levels back (compensation)", async () => {
        const log = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        const spy = jest.spyOn(log, "createAuditEntries").mockRejectedValue(new Error("db down"));
        try {
          // To a location with a level (two updates) and to one without (an update and a create).
          expect((await transfer("TRF-A", own, other, 4)).status).toBe(500);
          expect((await transfer("TRF-A", own, third, 4)).status).toBe(500);
          expect(spy).toHaveBeenCalledTimes(2);
        } finally {
          spy.mockRestore();
        }
        expect(await stock("TRF-A")).toEqual({ [own]: 10, [other]: 5 });
        expect(await audit()).toHaveLength(0);
      });

      it("a failure while the stock is written leaves both levels as they were", async () => {
        const inventory = getContainer().resolve(Modules.INVENTORY);
        const spy = jest
          .spyOn(inventory, "createInventoryLevels")
          .mockRejectedValue(new Error("destination down"));
        try {
          expect((await transfer("TRF-A", own, third, 4)).status).toBe(500);
        } finally {
          spy.mockRestore();
        }
        expect(await stock("TRF-A")).toEqual({ [own]: 10, [other]: 5 });
        expect(await audit()).toHaveLength(0);
      });

      it("transfers of one product at once never take more than the source has", async () => {
        // 10 at the source; five transfers of 4 at once: two fit, the third would oversell.
        const results = await Promise.all([
          transfer("TRF-A", own, other, 4),
          transfer("TRF-A", own, third, 4),
          transfer("TRF-A", own, other, 4),
          transfer("TRF-A", own, third, 4),
          transfer("TRF-A", own, other, 4),
        ]);
        const statuses = results.map((r) => r.status);
        // 400 = not enough left; 409 = the product stayed locked (try again). Never a 500.
        expect(statuses.filter((s) => ![200, 400, 409].includes(s))).toEqual([]);
        const moved = statuses.filter((s) => s === 200).length;
        expect(moved).toBeGreaterThanOrEqual(1);
        expect(moved).toBeLessThanOrEqual(2);
        const after = await stock("TRF-A");
        expect(after[own]).toBe(10 - 4 * moved);
        expect(after[own]).toBeGreaterThanOrEqual(0);
        // Nothing is lost or made: 15 units before, 15 after.
        expect(Object.values(after).reduce((a, b) => a + b, 0)).toBe(15);
        expect(await audit()).toHaveLength(moved);
        // With no 409 both that fit went through.
        if (!statuses.includes(409)) expect(moved).toBe(2);
      });
    });
  },
});
