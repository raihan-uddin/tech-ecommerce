import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { safeForLog } from "./database-error";
import { JOB_ALERT } from "./job-alerts";

// Order and invoice numbers without gaps (issue 2271; docs/architecture/order-numbers.md §5). A new
// order has a temporary number below 0; the real one comes from the table order_number_counter when
// the order is finished. Without a row there (the switch is not made) Medusa numbers the orders
// itself, and nothing here changes anything.
//
// Lock order for everything that takes both: the order's row, then the counter. The counter is last,
// and nothing else is asked while it is held.

type Raw = {
  raw(sql: string, bindings?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
};
type Pg = { transaction<T>(run: (trx: Raw) => Promise<T>): Promise<T> };

/**
 * One stuck session must not hold up every checkout. The limit is for a whole statement: a row that
 * others wait for too is two waits, and `lock_timeout` counts each of them alone. With the tries:
 * about 3 seconds when the counter is held, 6 when the order's row is as well.
 */
const STATEMENT_TIMEOUT = "1s";
const TRIES = 3;

/** The order's number as customers may see it, or null: a number below 0 is temporary. */
export const realOrderNumber = (n: number | null | undefined): number | null =>
  typeof n === "number" && n > 0 ? n : null;

/** For the activity log, which nobody can change: the number under `order`, or nothing. */
export const orderNumberFact = (n: number | null | undefined): { order?: number } => {
  const order = realOrderNumber(n);
  return order === null ? {} : { order };
};

/** How an order without a number is named: when it was placed, in Dhaka time. */
export const placedAt = (at: string | Date, locale: "en" | "bn" = "en") =>
  new Date(at).toLocaleString(locale === "bn" ? "bn-BD-u-nu-latn" : "en-GB", {
    timeZone: "Asia/Dhaka",
    dateStyle: "medium",
    timeStyle: "short",
    ...(locale === "bn" && { hour12: false }),
  });

/** Staff, on packing and booking. */
export const NOT_FINISHED =
  "This order is not finished: it has no order number yet. If it was placed just now, try again in 10 minutes. If not, call the customer. / " +
  "এই অর্ডারটি সম্পন্ন হয়নি: এর অর্ডার নম্বর এখনো নেই। এইমাত্র অর্ডার করা হয়ে থাকলে 10 মিনিট পরে আবার চেষ্টা করুন। তা না হলে গ্রাহককে কল করুন।";

/** Answered as 409 with its own text: an error of this shape keeps it (see StockBusyError). */
export class NoOrderNumberError extends Error {
  readonly status = 409;
  readonly statusCode = 409;
  readonly expose = true;
  constructor(message = NOT_FINISHED) {
    super(message);
  }
}

/** `work` in a short transaction of its own, tried again when it fails. Repeating is safe. */
async function inOwnTransaction<T>(container: MedusaContainer, work: (trx: Raw) => Promise<T>) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  for (let attempt = 1; ; attempt++) {
    try {
      return await pg.transaction(async (trx) => {
        await trx.raw(`set local statement_timeout = '${STATEMENT_TIMEOUT}'`);
        return work(trx);
      });
    } catch (err) {
      if (attempt === TRIES) throw err;
    }
  }
}

const reason = (err: unknown) => {
  const safe = safeForLog(err);
  return safe instanceof Error ? safe.message : String(safe);
};

/** The order's number, its row locked until the end of the transaction. */
async function lockOrder(trx: Raw, orderId: string): Promise<number> {
  const { rows } = await trx.raw(`select display_id from "order" where id = ? for update`, [
    orderId,
  ]);
  if (!rows[0]) throw new Error("the order does not exist");
  return rows[0].display_id as number;
}

/**
 * Gives a finished order its number, the next one without a gap, and answers it. An order that has
 * a number keeps it, so calling again is safe. Null: it has none and cannot get one now (the reason
 * is in the log), or the switch is not made. Never throws: a paid order must not fail over this.
 *
 * NEVER call it inside a transaction that holds the order's row: it would wait for its own caller.
 * Sends no event: if Medusa's Index module is ever switched on, `order.updated` must follow.
 */
export async function giveOrderNumber(
  container: MedusaContainer,
  orderId: string,
): Promise<number | null> {
  try {
    return await inOwnTransaction(container, async (trx) => {
      const has = realOrderNumber(await lockOrder(trx, orderId));
      if (has) return has;
      const { rows } = await trx.raw(
        `select last_number, spare from order_number_counter for update`,
      );
      if (!rows[0]) return null;
      const { last_number: last, spare } = rows[0] as { last_number: number; spare: number[] };
      const number = spare.length ? Math.min(...spare) : last + 1;
      await trx.raw(
        `update order_number_counter
            set last_number = greatest(last_number, ?::int), spare = array_remove(spare, ?::int),
                updated_at = now()`,
        [number, number],
      );
      await trx.raw(`update "order" set display_id = ?, updated_at = now() where id = ?`, [
        number,
        orderId,
      ]);
      return number;
    });
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`[order-number] order ${orderId} got no number: ${reason(err)}`);
    return null;
  }
}

/**
 * ONLY for the undo of the step that gave this order its number, in the same checkout: it cannot see
 * who gave the number, or whether a customer has it already. The next order gets the number, and this
 * one a temporary one again. Does nothing for an order without a number, or before
 * the switch. A number that is spare already, or from before the series, is refused. Never throws,
 * because Medusa's other undo steps still have to run: what fails is an alert in the log.
 *
 * As with `giveOrderNumber`: never inside a transaction that holds the order's row.
 */
export async function takeBackOrderNumber(
  container: MedusaContainer,
  orderId: string,
): Promise<void> {
  try {
    await inOwnTransaction(container, async (trx) => {
      const number = realOrderNumber(await lockOrder(trx, orderId));
      if (!number) return;
      const { rows } = await trx.raw(`select spare from order_number_counter for update`);
      if (!rows[0]) return;
      // The table's own check refuses a number outside the series, but cannot see one twice.
      if ((rows[0].spare as number[]).includes(number)) {
        throw new Error(`number ${number} is spare already`);
      }
      await trx.raw(
        `update order_number_counter
            set spare = array_append(spare, ?::int), updated_at = now()`,
        [number],
      );
      await trx.raw(
        `update "order"
            set display_id = nextval(pg_get_serial_sequence('"order"', 'display_id')),
                updated_at = now()
          where id = ?`,
        [orderId],
      );
    });
  } catch (err) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`${JOB_ALERT} order number of ${orderId} did not come back: ${reason(err)}`);
  }
}
