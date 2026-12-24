import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { errorText } from "../../src/admin/lib/sdk";
import { shopToday } from "../../src/lib/expected-restock";
import { seedRoles } from "../../src/lib/rbac/seed-roles";
import { seedStore, type SeedStoreResult } from "../../src/lib/seed-store";
import { STOCK_BUSY_MESSAGE } from "../../src/lib/stock-lock";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { loadAllClients } from "../helpers/clients";
import { staffUser } from "../helpers/staff";

jest.setTimeout(180 * 1000);

const [client] = loadAllClients();
const SKUS = ["CAM-1", "CAM-2", "CAM-3"];
const START = 10;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ api, getContainer }) => {
    describe("stock writes share one lock per product (issue 1622)", () => {
      let seeded: SeedStoreResult;
      let owner: Awaited<ReturnType<typeof staffUser>>;
      let location: string;
      const item: Record<string, string> = {};
      const variant: Record<string, string> = {};

      const post = (path: string, body: object = {}) =>
        api.post(`/admin${path}`, body, { headers: owner.headers, validateStatus: () => true });
      const edit = (sku: string, quantity: number) =>
        post(`/inventory-items/${item[sku]}/location-levels/${location}`, {
          stocked_quantity: quantity,
        });
      const batch = (rows: [string, number][]) =>
        post("/inventory-items/location-levels/batch", {
          update: rows.map(([sku, quantity]) => ({
            inventory_item_id: item[sku],
            location_id: location,
            stocked_quantity: quantity,
          })),
        });
      /** A previewed count sheet, ready to apply. */
      const counted = async (rows: [string, number][]) => {
        const csv = `sku,quantity\n${rows.map((r) => r.join(",")).join("\n")}\n`;
        const preview = await post("/stock-count/preview", { csv });
        expect(preview.data.changes).toHaveLength(rows.length);
        return () => post("/stock-count/apply", { csv, token: preview.data.token });
      };
      /** An expected restock of `quantity` units, ready to receive. */
      const delivery = async (sku: string, quantity: number) => {
        const made = await post("/expected-restocks", {
          variant_id: variant[sku],
          quantity,
          expected_date: shopToday(new Date(Date.now() + 7 * 86_400_000)),
        });
        const id = made.data.expected_restock.id as string;
        return () => post(`/expected-restocks/${id}/receive`, { location_id: location });
      };
      const stocked = async (sku: string) => {
        const [level] = await getContainer()
          .resolve(Modules.INVENTORY)
          .listInventoryLevels({ inventory_item_id: item[sku]!, location_id: location });
        return Number(level!.stocked_quantity);
      };
      /** Every audited change of this product's stock, as [from, to], oldest first. */
      const trail = async (sku: string) => {
        const pair = `${item[sku]}:${location}`;
        const qty = (v: unknown) => Number((v as { stocked_quantity: unknown }).stocked_quantity);
        const rows = await getContainer()
          .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
          .listAuditEntries(
            { action: ["stock.count", "stock.adjust", "stock.batch", "expected_restock.receive"] },
            { order: { created_at: "ASC" }, take: null },
          );
        return rows.flatMap((r): [string, number, number][] => {
          const before = r.before as Record<string, unknown>;
          const after = r.after as Record<string, unknown>;
          if (r.action === "stock.adjust") {
            return r.entity_id === pair ? [[r.action, qty(before), qty(after)]] : [];
          }
          if (r.action === "stock.batch") {
            const state = after.state as Record<string, unknown>;
            return before[pair] ? [[r.action, qty(before[pair]), qty(state[pair])]] : [];
          }
          return after.inventory_item_id === item[sku] ? [[r.action, qty(before), qty(after)]] : [];
        });
      };
      /**
       * The audit trail is one chain: it starts at the stock the test began with, every entry
       * starts where the one before it ended, and the last one ends at the stock there is now.
       */
      const expectChain = async (sku: string, entries: number) => {
        // A core route's entry is written just after its response has gone out.
        let steps = await trail(sku);
        for (let i = 0; steps.length < entries && i < 40; i++) {
          await sleep(50);
          steps = await trail(sku);
        }
        expect(steps).toHaveLength(entries);
        let at = START;
        for (const [, from, to] of steps) {
          expect(from).toBe(at);
          at = to;
        }
        expect(await stocked(sku)).toBe(at);
      };

      beforeEach(async () => {
        const container = getContainer();
        seeded = await seedStore(container, client!);
        await seedRoles(container);
        owner = await staffUser(container, "owner");
        location = seeded.locationIds[0]!;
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
                  manage_inventory: true,
                  prices: [{ currency_code: "bdt", amount: 1000 }],
                },
              ],
            })),
          },
        });
        const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
          entity: "product_variant",
          fields: ["id", "sku", "inventory_items.inventory_item_id"],
          filters: { sku: SKUS },
        });
        for (const v of data as {
          id: string;
          sku: string;
          inventory_items: { inventory_item_id: string }[];
        }[]) {
          variant[v.sku] = v.id;
          item[v.sku] = v.inventory_items[0]!.inventory_item_id;
        }
        const inventory = container.resolve(Modules.INVENTORY);
        await inventory.createInventoryLevels(
          SKUS.map((sku) => ({
            inventory_item_id: item[sku]!,
            location_id: location,
            stocked_quantity: START,
          })),
        );
        // Every level write takes 150 ms, so two writes started together always overlap: each
        // has read the stock before the other has written it. Without the lock every test of
        // two writes below fails.
        const write = inventory.updateInventoryLevels.bind(inventory) as (
          ...args: unknown[]
        ) => Promise<unknown>;
        jest.spyOn(inventory, "updateInventoryLevels").mockImplementation((async (
          ...args: unknown[]
        ) => {
          await sleep(150);
          return write(...args);
        }) as never);
      });

      afterEach(() => {
        jest.restoreAllMocks();
      });

      it("a receive and a stock count of one product at once: the right stock, one audit chain", async () => {
        const receive = await delivery("CAM-1", 5);
        const apply = await counted([["CAM-1", 20]]);
        const [received, applied] = await Promise.all([receive(), apply()]);
        expect(received.status).toBe(200);
        if (applied.status === 200) {
          // The count was first; the delivery was added to the counted stock.
          expect(await stocked("CAM-1")).toBe(25);
          expect((await trail("CAM-1")).map((s) => s[0])).toEqual([
            "stock.count",
            "expected_restock.receive",
          ]);
          await expectChain("CAM-1", 2);
        } else {
          // The delivery was first, so the count no longer matches its preview: not applied.
          expect(applied.status).toBe(409);
          expect(applied.data.message).toMatch(
            /Count the products that were sold or received again/,
          );
          expect(await stocked("CAM-1")).toBe(15);
          await expectChain("CAM-1", 1);
        }
      });

      it("a receive and a manual edit of one stock level at once", async () => {
        const receive = await delivery("CAM-1", 5);
        const res = await Promise.all([receive(), edit("CAM-1", 40)]);
        expect(res.map((r) => r.status)).toEqual([200, 200]);
        // Edit then receive (45), or receive then edit (40); never the delivery alone (15).
        expect([40, 45]).toContain(await stocked("CAM-1"));
        await expectChain("CAM-1", 2);
      });

      it("two manual edits of one stock level at once", async () => {
        const res = await Promise.all([edit("CAM-1", 20), edit("CAM-1", 30)]);
        expect(res.map((r) => r.status)).toEqual([200, 200]);
        await expectChain("CAM-1", 2);
        expect((await trail("CAM-1")).map((s) => s[2]).sort()).toEqual([20, 30]);
      });

      it("two stock counts that share a product: the second leaves the shared one as counted", async () => {
        const first = await counted([
          ["CAM-1", 11],
          ["CAM-2", 12],
        ]);
        const second = await counted([
          ["CAM-2", 22],
          ["CAM-3", 23],
        ]);
        // Both read the stock before either writes, so the second learns of the first's write
        // only inside the lock (issue 1726): it writes its other product and reports CAM-2.
        const res = await Promise.all([first(), second()]);
        expect(res.map((r) => r.status)).toEqual([200, 200]);
        expect(res.map((r) => r.data.updated).sort()).toEqual([1, 2]);
        const late = res.find((r) => r.data.updated === 1)!;
        expect(late.data.not_applied).toMatchObject([{ sku: "CAM-2", problem: "stock_changed" }]);
        const now = await Promise.all(SKUS.map(stocked));
        expect(now).toEqual([11, res[0]!.data.updated === 2 ? 12 : 22, 23]);
        for (const sku of SKUS) await expectChain(sku, 1);
      });

      it("two batch writes naming the same products in opposite order: both finish, no mix", async () => {
        const res = await Promise.all([
          batch([
            ["CAM-1", 21],
            ["CAM-2", 22],
          ]),
          batch([
            ["CAM-2", 32],
            ["CAM-1", 31],
          ]),
        ]);
        expect(res.map((r) => r.status)).toEqual([200, 200]);
        expect([
          [21, 22],
          [31, 32],
        ]).toContainEqual([await stocked("CAM-1"), await stocked("CAM-2")]);
        await expectChain("CAM-1", 2);
        await expectChain("CAM-2", 2);
      });

      it("an id that is no inventory item takes no lock; too many names are refused", async () => {
        // Keys of other locks, and a made-up item id: all held here, so a request that tried to
        // take one would wait 3 s and answer 409.
        const locking = getContainer().resolve(Modules.LOCKING);
        const keys = ["staff-rbac:owners", "order-metadata:order_01", "iitem_01MADEUP"];
        for (const key of keys) await locking.acquire(key, { ownerId: "test", expire: 60 });
        const started = Date.now();
        const res = await Promise.all([
          ...keys.map((key) =>
            api.delete(`/admin/inventory-items/${key}`, {
              headers: owner.headers,
              validateStatus: () => true,
            }),
          ),
          post("/inventory-items/iitem_01MADEUP/location-levels/" + location, {
            stocked_quantity: 5,
          }),
          post("/inventory-items/location-levels/batch", {
            update: keys.map((key) => ({
              inventory_item_id: key,
              location_id: location,
              stocked_quantity: 5,
            })),
          }),
        ]);
        for (const r of res) expect(r.status).not.toBe(409);
        expect(Date.now() - started).toBeLessThan(2500);
        // The keys are still held by their owner: nothing took or released them.
        for (const key of keys) {
          expect(await locking.release(key, { ownerId: "test" })).toBe(true);
        }

        const tooMany = await post("/inventory-items/location-levels/batch", {
          update: Array.from({ length: 501 }, (_, i) => ({
            inventory_item_id: `iitem_${String(i).padStart(26, "0")}`,
            location_id: location,
            stocked_quantity: 1,
          })),
        });
        expect(tooMany.status).toBe(400);
        expect(tooMany.data.message).toMatch(/at most 500 products/);
        expect(errorText(new Error(tooMany.data.message)).bn).toMatch(/500টি/);
      });

      it("the retries of a failed audit entry do not hold the lock (issue 1726)", async () => {
        const log = getContainer().resolve<AuditLogModuleService>(AUDIT_LOG_MODULE);
        // Fails at once and again after 200 ms; stored on the third try, about 1.2 s later.
        const failing = jest.spyOn(log, "createAuditEntries");
        for (let i = 0; i < 2; i++) failing.mockRejectedValueOnce(new Error("db down"));
        expect((await edit("CAM-1", 40)).status).toBe(200);
        await getContainer()
          .resolve(Modules.LOCKING)
          .execute(item["CAM-1"]!, async () => {
            // The lock is free while the entry is still to come.
            expect(await trail("CAM-1")).toEqual([]);
          });
        // The retry stores the same before and after, once.
        await sleep(1500);
        expect(await trail("CAM-1")).toEqual([["stock.adjust", START, 40]]);
      });

      it("a product that stays locked: 409 that says to try again, nothing written", async () => {
        const receive = await delivery("CAM-1", 5);
        const apply = await counted([
          ["CAM-1", 20],
          ["CAM-2", 20],
        ]);
        // What Medusa's own stock step (a fulfilment, a checkout reservation) holds: the item id.
        const locking = getContainer().resolve(Modules.LOCKING);
        await locking.acquire(item["CAM-1"]!, { ownerId: "test", expire: 60 });
        const res = await Promise.all([edit("CAM-1", 40), receive(), apply()]);
        for (const r of res) {
          expect(r.status).toBe(409);
          expect(r.data.message).toBe(STOCK_BUSY_MESSAGE);
        }
        expect(await Promise.all(SKUS.map(stocked))).toEqual([START, START, START]);
        expect(await trail("CAM-1")).toEqual([]);
        // Another product is not held up, and the locked one works again once it is free.
        expect((await edit("CAM-3", 7)).status).toBe(200);
        await locking.release(item["CAM-1"]!, { ownerId: "test" });
        expect((await receive()).status).toBe(200);
        expect(await stocked("CAM-1")).toBe(15);
      });
    });
  },
});
