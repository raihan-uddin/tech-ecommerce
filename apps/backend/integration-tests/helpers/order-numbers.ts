import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

type Row = Record<string, unknown>;
export type Trx = {
  raw(sql: string, bindings?: unknown[]): Promise<{ rows: Row[] }>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  client: {
    acquireConnection(): Promise<
      Record<"on" | "off", (event: "notice", run: (n: { message?: string }) => void) => void>
    >;
  };
};
type Pg = Pick<Trx, "raw"> & {
  transaction(): Promise<Trx>;
  transaction<T>(run: (trx: Trx) => Promise<T>): Promise<T>;
};

const script = (name: string) =>
  readFileSync(join(__dirname, "../../../../infra/postgres", `order-numbers-${name}.sql`), "utf8");
const ON = script("on");
const OFF = script("off");

/**
 * Tests only (issue 2271): order numbers without gaps, switched by the same SQL files as in a shop.
 * The tables are emptied between tests, so a spec that needs the numbers on calls `on()` in its
 * `beforeEach`. The sequence and the index are not reset by that: `asBefore()` does it.
 */
export function orderNumbers(getContainer: () => MedusaContainer) {
  const pg = () => getContainer().resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const sql = async <T = Row>(query: string, values: unknown[] = []) =>
    (await pg().raw(query, values)).rows as T[];
  let made = 0;

  return {
    sql,
    /** A second session with an open transaction, e.g. to hold a lock. End it. */
    session: () => pg().transaction(),
    /** Answers what the file prints. */
    on: (floor?: number | string) =>
      pg().transaction(async (trx) => {
        await trx.raw(`select set_config('technova.order_number_floor', ?, true)`, [
          String(floor ?? ""),
        ]);
        const connection = await trx.client.acquireConnection();
        const printed: string[] = [];
        const print = (notice: { message?: string }) => printed.push(notice.message ?? "");
        connection.on("notice", print);
        try {
          await trx.raw(ON);
        } finally {
          connection.off("notice", print);
        }
        return printed.join("\n");
      }),
    off: () => pg().transaction(async (trx) => void (await trx.raw(OFF))),
    /** The files as somebody runs them by hand, without --single-transaction. */
    byHand: { on: () => sql(ON), off: () => sql(OFF) },
    /** Until this many sessions of this database wait for a lock. */
    untilWaiting: async (sessions = 1) => {
      for (let tries = 0; tries < 200; tries++) {
        const [row] = await sql<{ n: number }>(
          `select count(distinct l.pid)::int as n from pg_locks l join pg_stat_activity a using (pid)
            where not l.granted and a.datname = current_database()`,
        );
        if (row!.n >= sessions) return;
        await wait(25);
      }
      throw new Error(`fewer than ${sessions} session(s) wait for a lock`);
    },
    /** A shop that never had the switch. */
    asBefore: async () => {
      await sql(`delete from order_number_counter`);
      await sql(`drop index if exists "UX_order_real_number"`);
      await sql(
        `alter sequence order_display_id_seq increment by 1 no minvalue no maxvalue
           start with 1 restart with 1`,
      );
    },
    /** A bare order row; its number comes from Medusa's sequence unless it is given. */
    order: async ({ number, deleted = false }: { number?: number; deleted?: boolean } = {}) => {
      const id = `order_numbers_${++made}`;
      await sql(
        `insert into "order" (id, currency_code, display_id, deleted_at)
         values (?, 'bdt', coalesce(?::int, nextval('order_display_id_seq')), ?)`,
        [id, number ?? null, deleted ? new Date() : null],
      );
      return id;
    },
    numberOf: async (id: string) =>
      (await sql<{ display_id: number }>(`select display_id from "order" where id = ?`, [id]))[0]
        ?.display_id,
    counter: async () =>
      (
        await sql<{ first_number: number; last_number: number; spare: number[] }>(
          `select first_number, last_number, spare from order_number_counter`,
        )
      )[0],
  };
}
