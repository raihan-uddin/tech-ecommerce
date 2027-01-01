import { setTimeout as wait } from "node:timers/promises";
import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { giveOrderNumber, realOrderNumber, takeBackOrderNumber } from "../../src/lib/order-number";
import { orderNumbers } from "../helpers/order-numbers";

jest.setTimeout(300 * 1000);

// Order numbers without gaps (issue 2271, step 2): the switch (infra/postgres/order-numbers-*.sql)
// and the functions. Nothing in the shop calls them yet.

medusaIntegrationTestRunner({
  testSuite: ({ getContainer }) => {
    describe("order numbers without gaps", () => {
      const numbers = orderNumbers(getContainer);
      const { sql, session, on, off, asBefore, order, numberOf, counter, byHand, untilWaiting } =
        numbers;
      const give = (id: string) => giveOrderNumber(getContainer(), id);
      const takeBack = (id: string) => takeBackOrderNumber(getContainer(), id);
      const orders = async (n: number) => {
        const ids: string[] = [];
        for (let i = 0; i < n; i++) ids.push(await order());
        return ids;
      };
      const upTo = (n: number, from = 1) =>
        Array.from({ length: n - from + 1 }, (_, i) => from + i);
      const sorted = (numbers: (number | null | undefined)[]) =>
        [...numbers].sort((a, b) => Number(a) - Number(b));
      /** The index and the settings of the sequence, without where it stands. */
      const setup = async () => ({
        index: (
          await sql(`select indexdef from pg_indexes where indexname = 'UX_order_real_number'`)
        ).map((r) => r.indexdef),
        sequence: (
          await sql(
            `select data_type::text, start_value::text, min_value::text, max_value::text,
                    increment_by::text, cycle, cache_size::text
               from pg_sequences where sequencename = 'order_display_id_seq'`,
          )
        )[0],
      });
      let errors: jest.SpyInstance;
      const logged = () => errors.mock.calls.map(([line]) => String(line));

      beforeEach(async () => {
        await asBefore();
        errors = jest.spyOn(getContainer().resolve(ContainerRegistrationKeys.LOGGER), "error");
      });
      afterEach(() => errors.mockRestore());

      it("realOrderNumber: only a number above 0", () => {
        expect([12, -3, 0, null, undefined].map(realOrderNumber)).toEqual([
          12,
          null,
          null,
          null,
          null,
        ]);
      });

      describe("before the switch", () => {
        it("the functions answer Medusa's number and change nothing", async () => {
          const id = await order();
          expect(await give(id)).toBe(1);
          await takeBack(id);
          expect(await numberOf(id)).toBe(1);
          expect(await counter()).toBeUndefined();
          expect(logged()).toEqual([]);
        });

        it("off changes nothing", async () => {
          const before = await setup();
          await order();
          await off();
          expect(await setup()).toEqual(before);
          expect(await numberOf(await order())).toBe(2);
        });
      });

      describe("giving a number", () => {
        beforeEach(async () => {
          await order({ number: 100 });
          await on();
        });

        it("an order made by Medusa starts below 0 and gets the next number", async () => {
          const made = await getContainer()
            .resolve(Modules.ORDER)
            .createOrders({ currency_code: "bdt", items: [] } as never);
          const { id } = made as unknown as { id: string };
          expect(await numberOf(id)).toBe(-1);
          await sql(`update "order" set updated_at = '2020-01-01' where id = ?`, [id]);
          await sql(`update order_number_counter set updated_at = '2020-01-01'`);
          expect(await give(id)).toBe(101);
          expect(await numberOf(id)).toBe(101);
          expect(await counter()).toEqual({ first_number: 101, last_number: 101, spare: [] });
          expect(
            await sql(
              `select 1 from "order" o, order_number_counter c
                where o.id = ? and least(o.updated_at, c.updated_at) > now() - interval '1 minute'`,
              [id],
            ),
          ).toHaveLength(1);
        });

        it("40 at once: no gap, no number twice, also with numbers that came back", async () => {
          const ids = await orders(40);
          const first = await Promise.all(ids.map(give));
          expect(sorted(first)).toEqual(upTo(140, 101));
          expect(await Promise.all(ids.map(numberOf))).toEqual(first);

          await Promise.all(ids.slice(0, 15).map(takeBack));
          expect((await counter())!.spare).toHaveLength(15);
          expect(sorted(await Promise.all((await orders(20)).map(give)))).toEqual(
            sorted([...first.slice(0, 15), ...upTo(145, 141)]),
          );
          expect(await counter()).toEqual({ first_number: 101, last_number: 145, spare: [] });
          expect(logged()).toEqual([]);
        });

        it("the same order again and at the same time: one number", async () => {
          const id = await order();
          expect(await Promise.all([give(id), give(id), give(id)])).toEqual([101, 101, 101]);
          expect(await give(id)).toBe(101);
          expect((await counter())!.last_number).toBe(101);
        });

        it("undone after the number was taken: no gap, and the next try gets it", async () => {
          const id = await order();
          await sql(
            `create function order_numbers_fail() returns trigger language plpgsql as
               $f$ begin raise exception 'broken here'; end $f$`,
          );
          await sql(
            `create trigger order_numbers_fail before update of display_id on "order"
               for each row execute function order_numbers_fail()`,
          );
          try {
            expect(await give(id)).toBeNull();
          } finally {
            await sql(`drop function order_numbers_fail() cascade`);
          }
          expect(logged()).toEqual([expect.stringMatching(new RegExp(`${id}.*broken here`))]);
          expect(await numberOf(id)).toBe(-1);
          expect((await counter())!.last_number).toBe(100);
          expect(await give(id)).toBe(101);
        });

        it("the counter is held for good: gives up after three tries, without a number", async () => {
          const id = await order();
          const other = await session();
          try {
            await other.raw(`select 1 from order_number_counter for update`);
            const started = Date.now();
            expect(await give(id)).toBeNull();
            expect(Date.now() - started).toBeGreaterThan(2_800);
            expect(Date.now() - started).toBeLessThan(5_500);
          } finally {
            await other.rollback();
          }
          expect(logged()).toEqual([expect.stringMatching(/got no number: .*57014/)]);
          expect(await numberOf(id)).toBe(-1);
          expect(await give(id)).toBe(101);
        });

        it("the counter is held for 1.5 seconds: a later try gives the number", async () => {
          const id = await order();
          const other = await session();
          await other.raw(`select 1 from order_number_counter for update`);
          const given = give(id);
          await wait(1_500);
          await other.rollback();
          expect(await given).toBe(101);
          expect(logged()).toEqual([]);
        });

        it("others wait for the held counter too: the time limit holds for each of them", async () => {
          const ids = await orders(3);
          const other = await session();
          try {
            await other.raw(`select 1 from order_number_counter for update`);
            const timed = async (id: string) => {
              const started = Date.now();
              expect(await give(id)).toBeNull();
              return Date.now() - started;
            };
            const all = ids.map(timed);
            await untilWaiting(3);
            expect(Math.max(...(await Promise.all(all)))).toBeLessThan(5_500);
          } finally {
            await other.rollback();
          }
          expect(sorted(await Promise.all(ids.map(give)))).toEqual([101, 102, 103]);
        });

        it("an order that does not exist: null, and the counter stays", async () => {
          expect(await give("order_missing")).toBeNull();
          expect((await counter())!.last_number).toBe(100);
        });
      });

      describe("taking it back", () => {
        beforeEach(async () => void (await on()));

        it("the order is below 0 again, and the next orders get the smallest first", async () => {
          const [a, b, c] = (await orders(3)) as [string, string, string];
          for (const id of [a, b, c]) await give(id);
          await takeBack(c);
          await takeBack(a);
          expect([await numberOf(a), await numberOf(c)]).toEqual([-5, -4]);
          expect(await counter()).toEqual({ first_number: 1, last_number: 3, spare: [3, 1] });
          await takeBack(a); // again: nothing to take back
          const [d, e, f] = (await orders(3)) as [string, string, string];
          expect([await give(d), await give(e), await give(f)]).toEqual([1, 3, 4]);
          expect(logged()).toEqual([]);
        });

        it("a number that is spare already is refused, with an alert", async () => {
          const id = await order();
          await give(id);
          await sql(`update order_number_counter set spare = '{1}'`);
          await takeBack(id);
          expect((await counter())!.spare).toEqual([1]);
          expect(await numberOf(id)).toBe(1);
          expect(logged()).toEqual([
            expect.stringMatching(`\\[jobs\\] ALERT .*${id}.*1 is spare already`),
          ]);
        });

        it("a number from before the series is refused, with an alert", async () => {
          const id = await order({ number: 7 });
          await on(20);
          await takeBack(id);
          expect(await numberOf(id)).toBe(7);
          expect(await counter()).toEqual({ first_number: 21, last_number: 20, spare: [] });
          expect(logged()).toEqual([expect.stringContaining("[jobs] ALERT")]);
        });

        it("the counter is held for good: does not throw, and says so", async () => {
          const id = await order();
          await give(id);
          const other = await session();
          try {
            await other.raw(`select 1 from order_number_counter for update`);
            await takeBack(id);
          } finally {
            await other.rollback();
          }
          expect(await numberOf(id)).toBe(1);
          expect(logged()).toEqual([expect.stringContaining("[jobs] ALERT")]);
        });
      });

      describe("on", () => {
        it("a new shop starts at 1", async () => {
          await on();
          expect(await counter()).toEqual({ first_number: 1, last_number: 0, spare: [] });
          expect(await give(await order())).toBe(1);
        });

        it("goes on after the highest number, also of a deleted order", async () => {
          await order({ number: 7 });
          await order({ number: 12, deleted: true });
          await on();
          expect(await counter()).toEqual({ first_number: 13, last_number: 12, spare: [] });
        });

        it("twice, one after the other and at the same time: the second changes nothing", async () => {
          await order();
          await Promise.all([on(), on()]);
          await give(await order());
          const before = [await counter(), await setup()];
          await on();
          expect([await counter(), await setup()]).toEqual(before);
          expect(await numberOf(await order())).toBe(-2);
        });

        it("when it is on already it does not wait for a checkout", async () => {
          const id = await order();
          await on();
          const checkout = await session();
          try {
            await checkout.raw(`select 1 from "order" where id = ? for update`, [id]);
            const started = Date.now();
            await on();
            expect(Date.now() - started).toBeLessThan(2_000);
          } finally {
            await checkout.rollback();
          }
        });

        it("stops when a number was given twice, and changes nothing", async () => {
          const before = await setup();
          await order({ number: 5 });
          await order({ number: 5, deleted: true });
          await expect(on()).rejects.toThrow(/order numbers given twice: 5 /);
          expect(await counter()).toBeUndefined();
          expect(await setup()).toEqual(before);
          expect(await numberOf(await order())).toBe(1);
        });

        it("the index refuses a real number twice, not a temporary one", async () => {
          await order({ number: 5, deleted: true });
          await on();
          await expect(order({ number: 5 })).rejects.toThrow(/UX_order_real_number/);
          await order({ number: -5 });
          await order({ number: -5 });
        });

        it("the floor: used when it is higher, now or when the numbers are on already", async () => {
          await order({ number: 10 });
          await on(8);
          expect((await counter())!.last_number).toBe(10);
          const id = await order();
          await give(id);
          await takeBack(id);
          await on(11);
          expect(await counter()).toEqual({ first_number: 11, last_number: 11, spare: [11] });
          await on(50);
          expect(await counter()).toEqual({ first_number: 51, last_number: 50, spare: [] });
          expect(await give(id)).toBe(51);
          await asBefore();
          await on(90);
          expect(await counter()).toEqual({ first_number: 91, last_number: 90, spare: [] });
        });

        it.each(["-5", "12a", "1234567890"])("refuses the floor %s", async (floor) => {
          await expect(on(floor)).rejects.toThrow(/must be a number of 1 to 9 digits/);
          expect(await counter()).toBeUndefined();
        });

        it("always prints the floor and the next number", async () => {
          await order({ number: 10 });
          const line = (floor: string, next: number) =>
            `order numbers without gaps are on; floor: ${floor}; next number: ${next}`;
          expect(await on()).toBe(line("none", 11));
          expect(await on()).toBe(line("none", 11));
          expect(await on(8)).toBe(line("8, too low to count (the last number is 10)", 11));
          expect(await on(50)).toBe(line("50", 51));
          const [a, b] = (await orders(2)) as [string, string];
          await give(a);
          await give(b);
          await takeBack(a);
          expect(await on()).toBe(line("none", 51));
        });

        it("the row was deleted by hand: temporary numbers are not used twice", async () => {
          await on();
          const id = await order();
          await sql(`delete from order_number_counter`);
          await on();
          expect([await numberOf(id), await numberOf(await order())]).toEqual([-1, -2]);
        });
      });

      describe("run by hand, without --single-transaction", () => {
        it("on and off do the same", async () => {
          const before = await setup();
          await order();
          await byHand.on();
          expect(await counter()).toEqual({ first_number: 2, last_number: 1, spare: [] });
          const id = await order();
          expect(await numberOf(id)).toBe(-1);
          await byHand.off();
          expect(await setup()).toEqual(before);
          expect([await numberOf(id), await numberOf(await order())]).toEqual([2, 3]);
        });

        it.each(["on", "off"] as const)("%s gives up after 5 seconds too", async (name) => {
          const id = await order();
          if (name === "off") await on();
          const before = [await counter(), await setup()];
          const checkout = await session();
          try {
            await checkout.raw(`select 1 from "order" where id = ? for update`, [id]);
            const started = Date.now();
            await expect(byHand[name]()).rejects.toThrow(/lock timeout/);
            expect(Date.now() - started).toBeLessThan(8_000);
          } finally {
            await checkout.rollback();
          }
          expect([await counter(), await setup()]).toEqual(before);
        });
      });

      describe("off", () => {
        it("everything is as before, and Medusa numbers the orders on its own", async () => {
          const before = await setup();
          await order();
          await on();
          expect(await setup()).not.toEqual(before);
          const id = await order();
          await give(id);
          await off();
          expect(await setup()).toEqual(before);
          expect(await counter()).toBeUndefined();
          expect(await numberOf(id)).toBe(2);
          expect(await numberOf(await order())).toBe(3);
          await off();
          expect(await numberOf(await order())).toBe(4);
        });

        it("orders below 0 get a number, oldest first: spare ones, then upwards", async () => {
          await on();
          const given = await orders(3);
          for (const id of given) await give(id);
          await sql(`update "order" set created_at = now() + interval '1 hour' where id = ?`, [
            given[0],
          ]);
          const [a, b] = (await orders(2)) as [string, string];
          await sql(`update "order" set created_at = now() - interval '1 hour' where id = ?`, [b]);
          await takeBack(given[0]!); // 1 comes back, and this order is the newest
          await off();
          expect(await Promise.all([b, a, given[0]!].map(numberOf))).toEqual([1, 4, 5]);
          expect(await Promise.all(given.slice(1).map(numberOf))).toEqual([2, 3]);
          expect(await numberOf(await order())).toBe(6);
        });

        it("the last number came back and nobody waits: it is used next", async () => {
          await on();
          const [a, b] = (await orders(2)) as [string, string];
          for (const id of [a, b]) await give(id);
          await takeBack(b);
          await sql(`delete from "order" where id = ?`, [b]);
          await off();
          expect(await numberOf(await order())).toBe(2);
        });

        it("never goes back below the floor, or below an order deleted since", async () => {
          await on(50);
          await off();
          expect(await numberOf(await order())).toBe(51);
          await on();
          const id = await order();
          expect(await give(id)).toBe(52);
          await sql(`delete from "order" where id = ?`, [id]);
          await off();
          expect(await numberOf(await order())).toBe(53);
        });

        it("on again: a new series after the highest number", async () => {
          await on();
          await give(await order());
          await off();
          await order();
          await on();
          expect(await counter()).toEqual({ first_number: 3, last_number: 2, spare: [] });
          expect(await give(await order())).toBe(3);
        });

        it("waits for a checkout that holds its order, and does not deadlock", async () => {
          await on();
          const id = await order();
          const checkout = await session();
          await checkout.raw(`select 1 from "order" where id = ? for update`, [id]);
          const switched = off();
          await untilWaiting();
          await wait(1_500); // longer than the time after which Postgres looks for a deadlock
          await checkout.raw(`select 1 from order_number_counter for update`);
          await checkout.raw(`update order_number_counter set last_number = 1`);
          await checkout.raw(`update "order" set display_id = 1 where id = ?`, [id]);
          await checkout.commit();
          await switched;
          expect(await numberOf(id)).toBe(1);
          expect(await numberOf(await order())).toBe(2);
        });

        it("a transaction that read an order and then changes it is not killed", async () => {
          await on();
          const id = await order();
          const reader = await session();
          await reader.raw(`select 1 from "order" where id = ?`, [id]);
          const switched = off();
          await untilWaiting();
          await reader.raw(`update "order" set updated_at = now() where id = ?`, [id]);
          await reader.commit();
          await switched;
          expect(await numberOf(id)).toBe(1);
        });

        it("a checkout that does not end: gives up after 5 seconds, nothing has changed", async () => {
          await on();
          const id = await order();
          const before = [await counter(), await setup()];
          const checkout = await session();
          try {
            await checkout.raw(`select 1 from "order" where id = ? for update`, [id]);
            await expect(off()).rejects.toThrow(/lock timeout/);
          } finally {
            await checkout.rollback();
          }
          expect([await counter(), await setup()]).toEqual(before);
          expect(await numberOf(id)).toBe(-1);
        });

        it("a soft-deleted order stays below 0, and no number is skipped for it", async () => {
          await on();
          const deleted = await order({ deleted: true });
          const draft = await order();
          await off();
          expect([await numberOf(deleted), await numberOf(draft)]).toEqual([-1, 1]);
          expect(await numberOf(await order())).toBe(2);
          await on(); // starts below the deleted one
          expect(await numberOf(await order())).toBe(-2);
        });

        it("off and on while numbers are being given: none twice", async () => {
          await on();
          const ids = await orders(30);
          const giving = Promise.all(ids.map(give));
          await off();
          await on();
          await giving;
          await Promise.all(ids.map(give));
          expect(sorted(await Promise.all(ids.map(numberOf)))).toEqual(upTo(30));
        });
      });
    });
  },
});
