import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { errorText } from "../../src/admin/lib/sdk";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore } from "../../src/lib/seed-store";
import { STOCK_BUSY_MESSAGE } from "../../src/lib/stock-lock";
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
// `stock.edit`, and for staff limited to a location only out of their own (to any location:
// lead's decision of 24 Dec 2026 on the issue); audited with both locations and both levels;
// under the stock lock every stock write shares (issue 1622).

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
        transfer_id: string = randomUUID(),
      ) =>
        api.post(
          "/admin/stock-transfers",
          {
            transfer_id,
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
      /** Every activity-log row, once a row written after the response has had time to land. */
      const rows = async () => {
        await new Promise((r) => setTimeout(r, 500));
        return getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries({}, { take: null });
      };
      /** The screen has its own বাংলা for this refusal (not the English or a common line). */
      const inBangla = (message: string) => {
        expect([message, errorText(new Error(message)).bn]).not.toEqual([message, message]);
      };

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
          repeated: false,
        });
        expect(await stock("TRF-A")).toEqual({ [own]: 6, [other]: 9 });

        const entries = await audit();
        expect(entries).toHaveLength(1);
        // Exactly one row in all: none from the middleware for core writes (issue 1726).
        expect(await rows()).toHaveLength(1);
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
        inBangla(tooMany.data.message);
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
          transfer_id: randomUUID(),
          variant_id: variants["TRF-A"],
          from_location_id: own,
          to_location_id: other,
          quantity: 1,
        };
        for (const body of [
          { ...good, transfer_id: undefined },
          { ...good, transfer_id: "again" },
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
        // A page from before transfers had an id: the server's own words, in both languages.
        const old = await post({ ...good, transfer_id: undefined });
        expect(old.data.message).toMatch(/^This page is out of date\. .* \/ পেজটি পুরোনো/);
        const unknown = await post({ ...good, variant_id: "variant_nope" });
        expect(unknown.status).toBe(404);
        const untracked = await transfer("TRF-D", own, other, 1);
        expect(untracked.status).toBe(400);
        for (const res of [
          unknown,
          untracked,
          await post({ ...good, to_location_id: own }),
          await post({ ...good, to_location_id: "sloc_nope" }),
        ]) {
          inBangla(res.data.message);
        }
        expect(await stock("TRF-A")).toEqual({ [own]: 10, [other]: 5 });
        expect(await audit()).toHaveLength(0);
      });

      it("needs stock.edit", async () => {
        expect((await api.post("/admin/stock-transfers", {}, ok)).status).toBe(401);
        expect((await transfer("TRF-A", own, other, 1, viewer)).status).toBe(403);
        expect(await stock("TRF-A")).toEqual({ [own]: 10, [other]: 5 });
        expect(await audit()).toHaveLength(0);
      });

      // Lead's decision of 24 Dec 2026 (issue 317): only the source is location-checked.
      describe("staff limited to one location", () => {
        const denied = () =>
          getContainer()
            .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
            .listAuditEntries({ action: "stock.location_denied" });
        const post = (body: Record<string, unknown>) =>
          api.post(
            "/admin/stock-transfers",
            {
              transfer_id: randomUUID(),
              variant_id: variants["TRF-A"],
              to_location_id: other,
              quantity: 1,
              ...body,
            },
            { headers: scoped, ...ok },
          );

        it("from their own location to another: moved, the audit entry names both locations", async () => {
          const res = await transfer("TRF-A", own, other, 2, scoped);
          expect(res.status).toBe(200);
          expect(await stock("TRF-A")).toEqual({ [own]: 8, [other]: 7 });
          // To a location where the product has no level yet, too.
          expect((await transfer("TRF-A", own, third, 1, scoped)).status).toBe(200);
          expect(await stock("TRF-A")).toEqual({ [own]: 7, [other]: 7, [third]: 1 });

          const entries = await audit();
          expect(entries).toHaveLength(2);
          const toOther = entries.find(
            (e) => (e.after as { to_location_id?: string }).to_location_id === other,
          );
          expect(toOther).toMatchObject({
            actor_user_id: expect.any(String),
            before: { from_stocked: 10, to_stocked: 5 },
            after: { from_location_id: own, to_location_id: other, from_stocked: 8, to_stocked: 7 },
          });
          expect(await denied()).toHaveLength(0);
        });

        it("from another location: 403, nothing moved, the refusal is in the activity log", async () => {
          // Into their own location from another one: not theirs to take.
          const pull = await transfer("TRF-A", other, own, 1, scoped);
          expect(pull.status).toBe(403);
          expect(pull.data.message).toBe("Your role can change stock at your own location only.");
          inBangla(pull.data.message);
          // Between two locations that are not theirs.
          expect((await transfer("TRF-A", other, third, 1, scoped)).status).toBe(403);
          expect(await stock("TRF-A")).toEqual({ [own]: 10, [other]: 5 });
          expect(await audit()).toHaveLength(0);

          const rows = await denied();
          expect(rows).toHaveLength(2);
          for (const row of rows) {
            expect(row).toMatchObject({
              entity_type: "stock_location",
              entity_id: own,
              actor_user_id: expect.any(String),
              after: {
                method: "POST",
                path: "/admin/stock-transfers",
                locations: [other],
                unknown: false,
              },
            });
          }
        });

        it("a source that cannot be read (missing, a list, not a string): 403", async () => {
          const unreadable = [
            {}, // no source named
            { from_location_id: null },
            { from_location_id: "" },
            { from_location_id: [own] },
            { from_location_id: [own, other] },
            { from_location_id: { id: own } },
            { from_location_id: 1 },
          ];
          for (const body of unreadable) {
            expect([body, (await post(body)).status]).toEqual([body, 403]);
          }
          expect(await stock("TRF-A")).toEqual({ [own]: 10, [other]: 5 });
          expect(await audit()).toHaveLength(0);
          const rows = await denied();
          expect(rows).toHaveLength(unreadable.length);
          for (const row of rows) {
            expect(row.after).toMatchObject({ locations: [], unknown: true });
          }
        });
      });

      it("the same transfer sent twice at once, and once more: the units move once", async () => {
        const id = randomUUID();
        const send = (quantity = 4) =>
          transfer("TRF-A", own, other, quantity, owner, "See https://shop.test/a?b=1", id);
        const both = await Promise.all([send(), send()]);
        const again = await send();
        expect([...both, again].map((r) => r.status)).toEqual([200, 200, 200]);
        // One of the three moved the units, the others say that they did not.
        const moved = { ...again.data.transfer, repeated: expect.any(Boolean) };
        for (const res of both) expect(res.data.transfer).toMatchObject(moved);
        expect([...both, again].map((r) => r.data.transfer.repeated).sort()).toEqual([
          false,
          true,
          true,
        ]);
        expect(await stock("TRF-A")).toEqual({ [own]: 6, [other]: 9 });
        expect(await audit()).toHaveLength(1);

        // Other values under the same id: refused, so nobody believes that they were moved.
        const changed = await send(2);
        expect(changed.status).toBe(400);
        expect(changed.data.message).toMatch(/^An earlier try .* Nothing was moved now\. Reload/);
        inBangla(changed.data.message);
        // A new transfer of the same units is a new one.
        expect((await transfer("TRF-A", own, other, 4)).status).toBe(200);
        expect(await stock("TRF-A")).toEqual({ [own]: 2, [other]: 13 });
        expect(await audit()).toHaveLength(2);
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

      it("a transfer and a manual edit of the same product at once: neither write is lost", async () => {
        const levels = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ inventory_item_id: items["TRF-A"]! });
        const edit = (location: string, stocked_quantity: number) =>
          api.post(
            `/admin/inventory-items/${items["TRF-A"]}/location-levels/${location}`,
            { stocked_quantity },
            { headers: owner, ...ok },
          );
        /** The manual edits' entries: a core route's entry is written just after its response. */
        const adjusted = async (count: number) => {
          const read = () =>
            getContainer()
              .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
              .listAuditEntries({ action: "stock.adjust" });
          const end = Date.now() + 10_000;
          let found = await read();
          while (found.length < count && Date.now() < end) {
            await new Promise((r) => setTimeout(r, 50));
            found = await read();
          }
          return found;
        };
        expect(levels).toHaveLength(2);

        // The source is set to 20 while 4 leave it. One after the other, in either order: the
        // edit then the transfer (16) or the transfer then the edit (20). Without the shared lock
        // the transfer could write 10 − 4 = 6 over the edit.
        const atSource = await Promise.all([transfer("TRF-A", own, other, 4), edit(own, 20)]);
        expect(atSource.map((r) => r.status)).toEqual([200, 200]);
        const first = await stock("TRF-A");
        expect([16, 20]).toContain(first[own]);
        expect(first[other]).toBe(9);
        const [moved] = await audit();
        // What the transfer read is what it wrote from: 10 → 6 before the edit, 20 → 16 after it.
        expect([moved!.before, first[own]]).toEqual(
          first[own] === 16
            ? [{ from_stocked: 20, to_stocked: 5 }, 16]
            : [{ from_stocked: 10, to_stocked: 5 }, 20],
        );
        expect(await adjusted(1)).toHaveLength(1);

        // The same at the destination: it is set to 30 while 3 arrive (33, or 30 if the edit
        // came second); the source loses its 3 either way.
        const atTarget = await Promise.all([transfer("TRF-A", own, other, 3), edit(other, 30)]);
        expect(atTarget.map((r) => r.status)).toEqual([200, 200]);
        const second = await stock("TRF-A");
        expect(second[own]).toBe(first[own]! - 3);
        expect([30, 33]).toContain(second[other]);
        expect(await audit()).toHaveLength(2);
        expect(await adjusted(2)).toHaveLength(2);
      });

      it("a product that stays locked: 409 that says to try again, nothing written", async () => {
        // What any other stock write of the product holds (issue 1622): the inventory item id.
        const locking = getContainer().resolve(Modules.LOCKING);
        await locking.acquire(items["TRF-A"]!, { ownerId: "test", expire: 60 });
        const busy = await transfer("TRF-A", own, other, 4);
        expect(busy.status).toBe(409);
        expect(busy.data.message).toBe(STOCK_BUSY_MESSAGE);
        expect(await stock("TRF-A")).toEqual({ [own]: 10, [other]: 5 });
        expect(await audit()).toHaveLength(0);
        // Another product is not held up, and the locked one moves once it is free.
        expect((await transfer("TRF-B", own, other, 1)).status).toBe(200);
        await locking.release(items["TRF-A"]!, { ownerId: "test" });
        expect((await transfer("TRF-A", own, other, 4)).status).toBe(200);
        expect(await stock("TRF-A")).toEqual({ [own]: 6, [other]: 9 });
      });
    });
  },
});
