import { container as appContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { sessionIdOf } from "./gateway-provider";

/**
 * bKash takes the money when we send "execute". Before each one the payment session gets a note in
 * its own `data`: "an execute may have been sent" (issue 1820). Without it nobody could tell, after
 * a lost answer, whether a customer without an order may have paid. A server that stops while it
 * waits for bKash leaves an order without its payment: finish-paid-order.ts, which reads this too.
 *
 * `null` (written when the payment starts) means never sent. A session without the key was started
 * by a version before this note, so one may have been sent.
 */
export const EXECUTE_NOTE = "execute_sent_at";

/**
 * In the `data` of a payment that failed and was opened again (failed-payment.ts). bKash has
 * refused to take its money then, so it is only asked from now on: no second execute.
 */
export const REOPENED = "reopened";

type Raw = (
  sql: string,
  bindings?: unknown[],
) => Promise<{ rows: { note?: string | null; known?: boolean }[] }>;
const pg = () =>
  appContainer.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
    transaction: <T>(work: (trx: { raw: Raw }) => Promise<T>) => Promise<T>;
    raw: Raw;
  };

/**
 * Saves the note, on its own connection, so it stays whatever becomes of the checkout. Returns the
 * time of the first execute. Throws when it is not saved: then nothing may be sent.
 */
export async function noteExecute(reference: string): Promise<string> {
  const note = await pg().transaction(async (trx) => {
    await trx.raw("set local lock_timeout = '2s'");
    const { rows } = await trx.raw(
      `update payment_session
          set data = coalesce(data, '{}'::jsonb)
                     || jsonb_build_object('${EXECUTE_NOTE}', coalesce(data->>'${EXECUTE_NOTE}', now()::text))
        where id = ? and deleted_at is null
      returning data->>'${EXECUTE_NOTE}' as note`,
      [sessionIdOf(reference)],
    );
    return rows[0]?.note;
  });
  if (!note) throw new Error("the payment session is gone");
  return note;
}

/** Read from the database, never from a session loaded earlier. Not readable: it may be there. */
export async function executeMayBeSent(sessionId: string): Promise<boolean> {
  try {
    const { rows } = await pg().raw(
      `select data->>'${EXECUTE_NOTE}' as note, jsonb_exists(data, '${EXECUTE_NOTE}') as known
         from payment_session where id = ? and deleted_at is null`,
      [sessionId],
    );
    return !rows[0] || !!rows[0].note || !rows[0].known;
  } catch {
    return true;
  }
}
