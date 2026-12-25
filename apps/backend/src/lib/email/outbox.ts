import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId } from "@medusajs/framework/utils";
import { KEY_MS } from "./interrupted";
import { ERASED_RECIPIENT } from "../personal-data";
import { EMAIL_RETRY_WINDOW_MS, MAX_EMAIL_ATTEMPTS } from "./order-emails";
import { RETRIED } from "./templates";

/** Emails that failed for good are counted for this many days, then they are history. */
export const FAILED_DAYS = 7;

type Pg = { raw(sql: string, bindings: unknown[]): Promise<{ rows: Record<string, string>[] }> };

/**
 * Counts a staff email that did not go out among the failed ones (issue 2137). Staff invites and
 * password resets go straight to the email service, so nothing is stored about them: this row
 * holds no address and no link, and the retry job does not know its template.
 */
export async function countUnsentEmail(container: MedusaContainer, template: string) {
  try {
    const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
    await pg.raw(
      `insert into notification (id, "to", channel, template, data, status)
       values (?, 'staff', 'email', ?, '{}', 'failure')`,
      [generateEntityId(undefined, "noti"), template],
    );
  } catch (e) {
    container
      .resolve(ContainerRegistrationKeys.LOGGER)
      .error(`unsent email not counted: ${(e as Error).name}`);
  }
}

/**
 * How many stored emails still wait to go out, and how many never will. The same limits as the
 * `retry-failed-emails` job: a day, MAX_EMAIL_ATTEMPTS tries, and one more look at a last try
 * that was cut off, and only the templates it knows (`RETRIED`). An erased customer's emails are
 * left out: nobody can be called about them. Counts only, no address or order.
 */
export async function emailOutbox(container: MedusaContainer, now = new Date()) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const { rows } = await pg.raw(
    `select count(*) filter (where waits) as waiting, count(*) filter (where not waits) as failed
       from (select created_at >= ? and idempotency_key is not null and coalesce(template = any(?), false)
                    and (coalesce((data->>'_attempts')::int, 1) < ?
                    or coalesce((data->>'_sending')::timestamptz > ?, false)) as waits
               from notification
              where channel = 'email' and status <> 'success' and deleted_at is null
                and "to" <> ? and created_at >= ?) as emails`,
    [
      ago(EMAIL_RETRY_WINDOW_MS),
      RETRIED.flat(),
      MAX_EMAIL_ATTEMPTS,
      ago(KEY_MS),
      ERASED_RECIPIENT,
      ago(FAILED_DAYS * 24 * 60 * 60 * 1000),
    ],
  );
  return {
    waiting: Number(rows[0]!.waiting),
    failed: Number(rows[0]!.failed),
    failed_days: FAILED_DAYS,
  };
}
