import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";

/**
 * Contact tickets are kept for this long after they are closed (#851 security review L3), then
 * erased like an erase request: the row stays (ticket number, topic, status, dates) and the
 * personal fields are blanked and the private file deleted. The owner may change the period.
 * "Closed since" is the ticket's last update while closed.
 */
export const CONTACT_TICKET_RETENTION_MONTHS = 24;

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

/** Erases closed tickets past the retention. Returns how many rows were erased. */
export async function eraseOldContactTickets(container: MedusaContainer, now = new Date()) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - CONTACT_TICKET_RETENTION_MONTHS);
  // `message <> ''` skips rows already erased (an erase blanks the message).
  const { rows } = await pg.raw(
    `with due as (
       select id, attachment_key from contact_ticket
        where status = 'closed' and updated_at < ? and message <> '' and deleted_at is null
        for update
     )
     update contact_ticket t
        set name = 'Erased', phone = null, email = null, order_number = null, message = '',
            staff_note = null, attachment_key = null, attachment_name = null,
            attachment_mime = null, updated_at = now()
       from due
      where t.id = due.id
     returning due.attachment_key`,
    [cutoff.toISOString()],
  );
  const files = container.resolve(Modules.FILE);
  for (const row of rows) {
    const key = row.attachment_key;
    if (typeof key !== "string" || !key) continue;
    try {
      await files.deleteFiles(key);
    } catch {
      // The ticket no longer points at the file. A leftover private object is not public.
    }
  }
  return rows.length;
}

export default async function eraseOldContactTicketsJob(container: MedusaContainer) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const n = await eraseOldContactTickets(container);
    if (n) {
      logger.info(
        `[contact tickets] erased ${n} closed more than ${CONTACT_TICKET_RETENTION_MONTHS} months ago`,
      );
    }
  } catch (err) {
    logger.error(`[contact tickets] retention erase failed: ${(err as Error).message}`);
  }
}

// 03:45 Asia/Dhaka (21:45 UTC); the servers run in UTC.
export const config = { name: "erase-old-contact-tickets", schedule: "45 21 * * *" };
