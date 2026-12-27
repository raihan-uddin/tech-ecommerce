import { randomUUID } from "node:crypto";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules, ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { seedStore } from "../../src/lib/seed-store";
import { AUDIT_LOG_MODULE } from "../../src/modules/audit-log";
import type AuditLogModuleService from "../../src/modules/audit-log/service";
import { EXPECTED_RESTOCK_MODULE } from "../../src/modules/expected-restock";
import type ExpectedRestockModuleService from "../../src/modules/expected-restock/service";
import type { inStockTransaction } from "../../src/lib/stock-transaction";
import { receiveExpectedRestock } from "../../src/workflows/stock/expected-restock";
import { transferStock } from "../../src/workflows/stock/transfer-stock";
import { loadAllClients } from "../helpers/clients";

jest.setTimeout(180 * 1000);

/** What a test puts between the workflows and their database transaction. */
let mockAround: typeof inStockTransaction | undefined;
jest.mock("../../src/lib/stock-transaction", () => {
  const actual = jest.requireActual("../../src/lib/stock-transaction");
  return {
    ...actual,
    inStockTransaction: (...args: Parameters<typeof inStockTransaction>) =>
      (mockAround ?? actual.inStockTransaction)(...args),
  };
});
const { inStockTransaction: original } = jest.requireActual<{
  inStockTransaction: typeof inStockTransaction;
}>("../../src/lib/stock-transaction");

// The server stops in the middle of a stock transfer (issue 2018) or of receiving a delivery
// (issue 2019), and staff try again. A stop is played as it is: the work never goes on, its
// database connection is cut, and its locks are gone. An error would be no test of it, because
// Medusa undoes a workflow that fails, and a stopped server undoes nothing.

const [client] = loadAllClients();
const actor = { user_id: null, role: null };

/* eslint-disable @typescript-eslint/no-explicit-any */
type Stop = { at: "before" | "after"; nth: number; sql: RegExp } | { saved: true };
const STOCK = /^\s*(update|insert into) inventory_level/;
const RECORD = /^\s*update expected_restock/;
const ENTRY = /^\s*insert into audit_entry/;

medusaIntegrationTestRunner({
  env: {},
  testSuite: ({ getContainer }) => {
    describe("a server stop during a stock change, and another try", () => {
      let container: MedusaContainer;
      let here: string;
      let there: string;
      let empty: string;
      let variant_id: string;
      let inventory_item_id: string;

      beforeEach(async () => {
        container = getContainer();
        const seeded = await seedStore(container, client!);
        here = seeded.locationIds[0]!;
        const locations = container.resolve(Modules.STOCK_LOCATION);
        there = (await locations.createStockLocations({ name: "Second warehouse" })).id;
        empty = (await locations.createStockLocations({ name: "New showroom" })).id;
        const { result } = await createProductsWorkflow(container).run({
          input: {
            products: [
              {
                title: "Alpha camera",
                status: ProductStatus.PUBLISHED,
                options: [{ title: "Default", values: ["Default"] }],
                sales_channels: [{ id: seeded.salesChannelId }],
                variants: [
                  {
                    title: "Default",
                    sku: "STOP-A",
                    options: { Default: "Default" },
                    prices: [{ currency_code: "bdt", amount: 2500 }],
                  },
                ],
              },
            ],
          },
        });
        variant_id = result[0]!.variants[0]!.id;
        const inventory = container.resolve(Modules.INVENTORY);
        inventory_item_id = (await inventory.listInventoryItems({ sku: "STOP-A" }))[0]!.id;
        await inventory.createInventoryLevels([
          { inventory_item_id, location_id: here, stocked_quantity: 10 },
          { inventory_item_id, location_id: there, stocked_quantity: 5 },
        ]);
      });
      afterEach(async () => {
        jest.restoreAllMocks();
        mockAround = undefined;
        // The activity log's chain is whole, and Medusa's two copies of each number agree.
        expect((await pg().raw(`select * from audit_entry_verify_chain()`)).rows).toEqual([]);
        const { rows } = await pg().raw(
          `select id from inventory_level
            where (raw_stocked_quantity ->> 'value')::numeric is distinct from stocked_quantity
               or raw_reserved_quantity is null or raw_incoming_quantity is null`,
        );
        expect(rows).toEqual([]);
      });

      const stock = async () =>
        Object.fromEntries(
          (
            await container.resolve(Modules.INVENTORY).listInventoryLevels({ inventory_item_id })
          ).map((l) => [l.location_id, Number(l.stocked_quantity)]),
        );
      const audit = (action: string) =>
        container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE).listAuditEntries({ action });

      const pg = () => container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as any;

      /** Runs `work` until `stop`, then plays the end of the server. */
      const stopped = async (stop: Stop, work: () => Promise<unknown>) => {
        let reached!: (pid: number | null) => void;
        const there = new Promise<number | null>((resolve) => (reached = resolve));
        let end!: () => void;
        const never = new Promise<never>((_, reject) => {
          end = () => reject(new Error("the server stopped"));
        });
        never.catch(() => undefined);
        let count = 0;
        mockAround = async (scope, task) => {
          const result = await original(scope, async (trx) => {
            const halt = async () => {
              reached((await trx.raw("select pg_backend_pid() as pid", [])).rows[0]!.pid as number);
              return never;
            };
            return task({
              raw: async (sql, bindings) => {
                const here = "at" in stop && stop.sql.test(sql) && ++count === stop.nth;
                if (here && stop.at === "before") await halt();
                const answer = await trx.raw(sql, bindings);
                if (here) await halt();
                return answer;
              },
            });
          });
          if (!("saved" in stop)) return result;
          reached(null);
          return never;
        };
        const working = work().then(
          () => "finished",
          (err: Error) => `ended: ${err.message}`,
        );
        const pid = await Promise.race([there, working]);
        mockAround = undefined;
        expect(pid === null || typeof pid === "number" ? "stopped" : pid).toBe("stopped");
        if (pid) {
          await pg().raw("select pg_terminate_backend(?)", [pid]);
          for (let gone = false; !gone;) {
            const { rows } = await pg().raw("select 1 from pg_stat_activity where pid = ?", [pid]);
            gone = !rows.length;
          }
        }
        await container.resolve(Modules.LOCKING).releaseAll();
        /** Lets the abandoned work go, once the test has looked at everything. */
        return async () => {
          end();
          await working;
        };
      };

      const TRANSFER_STOPS: [string, Stop][] = [
        ["before the stock is written", { at: "before", nth: 1, sql: STOCK }],
        ["between the two locations", { at: "after", nth: 1, sql: STOCK }],
        ["after both locations", { at: "after", nth: 2, sql: STOCK }],
        ["after the entry, before the commit", { at: "after", nth: 1, sql: ENTRY }],
        ["right after the commit", { saved: true }],
      ];
      it.each(
        TRANSFER_STOPS.flatMap(([name, stop]) =>
          (["there", "empty"] as const).map((target) => [name, target, stop] as const),
        ),
      )("transfer, %s (to: %s): the units move once", async (_name, target, stop) => {
        const to_location_id = target === "there" ? there : empty;
        const input = {
          transfer_id: randomUUID(),
          variant_id,
          from_location_id: here,
          to_location_id,
          quantity: 4,
          actor,
        };
        const before = { [here]: 10, [there]: 5 };
        const moved = { ...before, [here]: 6, [to_location_id]: target === "there" ? 9 : 4 };
        const saved = "saved" in stop;

        const letGo = await stopped(stop, () => transferStock(container, input));
        expect(await stock()).toEqual(saved ? moved : before);
        expect(await audit("stock.transfer")).toHaveLength(saved ? 1 : 0);

        const events = jest.spyOn(container.resolve(Modules.EVENT_BUS), "emit");
        const { result } = await transferStock(container, input);
        expect(result).toMatchObject({
          quantity: 4,
          from: { stocked_quantity: 6 },
          to: { stocked_quantity: moved[to_location_id] },
        });
        expect(await stock()).toEqual(moved);
        expect(await audit("stock.transfer")).toHaveLength(1);
        // The shop and the search hear of it, also when only the second try could tell them.
        const sent = JSON.stringify(events.mock.calls);
        expect(sent).toContain('"inventory.inventory-level.updated"');
        expect(sent).toContain('"inventory-level.updated"');
        await letGo();
        expect(await stock()).toEqual(moved);
      });

      it("the shop cannot be told after the commit: logged, and staff see the success", async () => {
        const bus = container.resolve(Modules.EVENT_BUS);
        const emit = bus.emit.bind(bus);
        // Medusa's workflows call it too, for their own events.
        jest.spyOn(bus, "emit").mockImplementation((async (events: any, ...rest: any[]) => {
          if (JSON.stringify(events).includes("inventory-level.updated")) throw new Error("no bus");
          return (emit as any)(events, ...rest);
        }) as any);
        const log = jest.spyOn(container.resolve(ContainerRegistrationKeys.LOGGER), "error");
        const { result } = await transferStock(container, {
          transfer_id: randomUUID(),
          variant_id,
          from_location_id: here,
          to_location_id: there,
          quantity: 4,
          actor,
        });
        expect(result.repeated).toBe(false);
        expect(await stock()).toEqual({ [here]: 6, [there]: 9 });
        expect(String(log.mock.calls)).toContain("[stock] saved, but the shop pages");
      });

      it("the same transfer twice at once without the shop's lock: the database alone moves it once", async () => {
        const input = {
          transfer_id: randomUUID(),
          variant_id,
          from_location_id: here,
          to_location_id: there,
          quantity: 4,
          actor,
        };
        // Redis can lose a lock; the row locks and the entry's id hold without it.
        jest
          .spyOn(container.resolve(Modules.LOCKING), "execute")
          .mockImplementation((_keys, job) => job());
        const both = await Promise.all([1, 2].map(() => transferStock(container, input)));
        expect(both.map((r) => r.result.repeated).sort()).toEqual([false, true]);
        expect(await stock()).toEqual({ [here]: 6, [there]: 9 });
        // Different transfers at once: never more than there is.
        const three = await Promise.allSettled(
          [1, 2, 3].map(() => transferStock(container, { ...input, transfer_id: randomUUID() })),
        );
        expect(three.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        expect(await stock()).toEqual({ [here]: 2, [there]: 13 });
        expect(await audit("stock.transfer")).toHaveLength(2);
      });

      it.each([
        ["before the stock is written", { at: "before", nth: 1, sql: STOCK }],
        ["after the stock is written", { at: "after", nth: 1, sql: STOCK }],
        ["after the record is closed", { at: "after", nth: 1, sql: RECORD }],
        ["after the entry, before the commit", { at: "after", nth: 1, sql: ENTRY }],
        ["right after the commit", { saved: true }],
      ] as [string, Stop][])(
        "delivery received, %s: closed only with its stock, added once",
        async (_name, stop) => {
          const records = container.resolve<ExpectedRestockModuleService>(EXPECTED_RESTOCK_MODULE);
          const { id } = await records.createExpectedRestocks({
            variant_id,
            quantity: 7,
            expected_date: "2030-01-01",
          });
          const status = async () => (await records.retrieveExpectedRestock(id)).status;
          const receive = () => receiveExpectedRestock(container, { id, location_id: here, actor });
          const saved = "saved" in stop;

          const letGo = await stopped(stop, receive);
          expect([await status(), (await stock())[here]]).toEqual(
            saved ? ["received", 17] : ["open", 10],
          );
          expect(await audit("expected_restock.receive")).toHaveLength(saved ? 1 : 0);

          if (saved) await expect(receive()).rejects.toThrow(/already received/);
          else await receive();
          expect([await status(), (await stock())[here]]).toEqual(["received", 17]);
          expect(await audit("expected_restock.receive")).toHaveLength(1);
          await letGo();
          expect((await stock())[here]).toBe(17);
        },
      );
    });
  },
});
