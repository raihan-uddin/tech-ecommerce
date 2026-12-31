import { medusaIntegrationTestRunner } from "@medusajs/test-utils";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import { Migration20261231114019 } from "../../src/modules/shop-settings/migrations/Migration20261231114019";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";

jest.setTimeout(300 * 1000);

// The table of the order number counter (issue 2271, step 1): what the database itself refuses.

type Row = { id?: string | null; first?: number | null; last?: number | null; spare?: unknown };

medusaIntegrationTestRunner({
  testSuite: ({ getContainer }) => {
    describe("order_number_counter", () => {
      const pg = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION);
      const sql = async (query: string, values: unknown[] = []) =>
        (await pg().raw(query, values as never)).rows as Record<string, unknown>[];
      /** One row; `spare` as Postgres writes an array, e.g. `{101,103}`. */
      const add = ({ id = "order", first = 101, last = 105, spare = "{}" }: Row = {}) =>
        sql(
          `insert into order_number_counter (id, first_number, last_number, spare)
           values (?, ?, ?, ?) returning *`,
          [id, first, last, spare],
        );

      it("is empty after the migrations", async () => {
        expect(await sql(`select * from order_number_counter`)).toEqual([]);
      });

      it.each<[string, Row, number[]]>([
        ["nothing given yet", { last: 100 }, []],
        ["the very first number of a new shop", { first: 1, last: 0 }, []],
        ["numbers given", {}, []],
        ["spare numbers, both ends included", { spare: "{101,103,105}" }, [101, 103, 105]],
      ])("accepts: %s", async (_, row, spare) => {
        const [saved] = await add(row);
        expect(saved).toMatchObject({ id: "order", spare, deleted_at: null });
        expect(saved!.created_at).toBeInstanceOf(Date);
        expect(saved!.updated_at).toBeInstanceOf(Date);
      });

      it("spare is empty when it is not given", async () => {
        const [saved] = await sql(
          `insert into order_number_counter (id, first_number, last_number)
           values ('order', 1, 0) returning spare`,
        );
        expect(saved).toEqual({ spare: [] });
      });

      it.each<[string, Row, RegExp]>([
        ["another id", { id: "invoice" }, /order_number_counter_id_check/],
        ["no id", { id: null }, /null value in column "id"/],
        ["first number 0", { first: 0, last: 0 }, /order_number_counter_first_number_check/],
        ["negative numbers", { first: -5, last: -1 }, /order_number_counter_first_number_check/],
        ["no first number", { first: null }, /null value in column "first_number"/],
        ["last number too low", { last: 99 }, /order_number_counter_last_number_check/],
        ["negative last number", { first: 1, last: -1 }, /order_number_counter_last_number_check/],
        ["no last number", { last: null }, /null value in column "last_number"/],
        ["spare below the first", { spare: "{103,100}" }, /order_number_counter_spare_check/],
        ["spare above the last", { spare: "{103,106}" }, /order_number_counter_spare_check/],
        ["negative spare", { spare: "{-3}" }, /order_number_counter_spare_check/],
        ["spare before any is given", { last: 100, spare: "{101}" }, /_spare_check/],
        ["null inside spare", { spare: "{101,NULL}" }, /order_number_counter_spare_check/],
        ["no spare list", { spare: null }, /null value in column "spare"/],
        ["text in spare", { spare: "{abc}" }, /invalid input syntax for type integer/],
      ])("refuses: %s", async (_, row, error) => {
        await expect(add(row)).rejects.toThrow(error);
        expect(await sql(`select * from order_number_counter`)).toEqual([]);
      });

      it("refuses a second row, also when the first is marked as deleted", async () => {
        await add();
        await expect(add()).rejects.toThrow(/order_number_counter_pkey/);
        await sql(`update order_number_counter set deleted_at = now()`);
        await expect(add()).rejects.toThrow(/order_number_counter_pkey/);
      });

      it("refuses an update that leaves a spare number outside the series", async () => {
        await add({ spare: "{105}" });
        for (const change of ["last_number = 104", "first_number = 106"]) {
          await expect(sql(`update order_number_counter set ${change}`)).rejects.toThrow(
            /order_number_counter_spare_check/,
          );
        }
        expect(await sql(`select first_number, last_number from order_number_counter`)).toEqual([
          { first_number: 101, last_number: 105 },
        ]);
      });

      it("the model reads the row, with spare as numbers", async () => {
        await add({ spare: "{102,104}" });
        const settings = getContainer().resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
        expect(await settings.listOrderNumberCounters({})).toEqual([
          expect.objectContaining({
            id: "order",
            first_number: 101,
            last_number: 105,
            spare: [102, 104],
          }),
        ]);
      });

      it("down removes only this table; up makes the same one again", async () => {
        const shape = async (db: { raw: (query: string) => Promise<{ rows: unknown[] }> }) => {
          const answers: unknown[][] = [];
          for (const query of [
            `select column_name, data_type, udt_name, is_nullable, column_default
               from information_schema.columns
              where table_name = 'order_number_counter' order by column_name`,
            `select conname, pg_get_constraintdef(oid) as rule from pg_constraint
              where conrelid = to_regclass('order_number_counter') and contype in ('c', 'p')
              order by conname`,
            `select indexname, indexdef from pg_indexes
              where tablename = 'order_number_counter' order by indexname`,
            `select to_regclass('shop_setting')::text as other`,
          ]) {
            answers.push((await db.raw(query)).rows);
          }
          return answers;
        };
        const run = async (
          db: { raw: (query: string) => Promise<unknown> },
          direction: "up" | "down",
        ) => {
          const migration = new Migration20261231114019(null as never, null as never);
          await migration[direction]();
          for (const query of migration.getQueries()) await db.raw(String(query));
        };

        const before = await shape(pg());
        expect(before[0]).toHaveLength(7);
        expect(before[0]).toContainEqual(
          expect.objectContaining({ column_name: "spare", udt_name: "_int4" }),
        );
        expect(before[1]).toHaveLength(5);
        expect(before[2]).toHaveLength(2);

        const trx = await pg().transaction();
        try {
          await run(trx, "down");
          expect(await shape(trx)).toEqual([[], [], [], [{ other: "shop_setting" }]]);
          await run(trx, "up");
          expect(await shape(trx)).toEqual(before);
        } finally {
          await trx.rollback();
        }
      });
    });
  },
});
