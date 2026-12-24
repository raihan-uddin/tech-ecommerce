import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { KEY_MS } from "./interrupted";
import { EMAIL_RETRY_WINDOW_MS, MAX_EMAIL_ATTEMPTS } from "./order-emails";

/** Emails that failed for good are counted for this many days, then they are history. */
export const FAILED_DAYS = 7;

type Pg = { raw(sql: string, bindings: unknown[]): Promise<{ rows: Record<string, string>[] }> };

/**
 * How many stored emails still wait to go out, and how many never will. The same limits as the
 * `retry-failed-emails` job: a day, MAX_EMAIL_ATTEMPTS tries, and one more look at a last try
 * that was cut off. Counts only, no address or order.
 */
export async function emailOutbox(container: MedusaContainer, now = new Date()) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const { rows } = await pg.raw(
    `select count(*) filter (where waits) as waiting, count(*) filter (where not waits) as failed
       from (select created_at >= ? and (coalesce((data->>'_attempts')::int, 1) < ?
                    or coalesce((data->>'_sending')::timestamptz > ?, false)) as waits
               from notification
              where channel = 'email' and status <> 'success' and deleted_at is null
                and created_at >= ?) as emails`,
    [
      ago(EMAIL_RETRY_WINDOW_MS),
      MAX_EMAIL_ATTEMPTS,
      ago(KEY_MS),
      ago(FAILED_DAYS * 24 * 60 * 60 * 1000),
    ],
  );
  return {
    waiting: Number(rows[0]!.waiting),
    failed: Number(rows[0]!.failed),
    failed_days: FAILED_DAYS,
  };
}
