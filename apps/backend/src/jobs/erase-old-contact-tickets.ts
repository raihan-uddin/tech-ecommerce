import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { deletePrivateFiles, listPrivateFiles } from "../lib/private-files";
import { failureOf } from "../lib/db-failure";

/**
 * Contact tickets are kept for this long after they are closed (#851 security review L3), then
 * erased like an erase request: the row stays (ticket number, topic, status, dates) and the
 * personal fields are blanked and the private file deleted. The owner may change the period.
 * "Closed since" is the ticket's last update while closed.
 */
export const CONTACT_TICKET_RETENTION_MONTHS = 24;

type Raw = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};
type Pg = Raw & { transaction: <T>(job: (trx: Raw) => Promise<T>) => Promise<T> };

/** Erases closed tickets past the retention. Returns how many rows were erased. */
export async function eraseOldContactTickets(container: MedusaContainer, now = new Date()) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - CONTACT_TICKET_RETENTION_MONTHS);
  // `message <> ''` skips rows already erased (an erase blanks the message).
  const { count, files } = await pg.transaction(async (trx) => {
    const { rows } = await trx.raw(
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
    const keys = rows.map((r) => r.attachment_key);
    return { count: rows.length, files: await listPrivateFiles(trx, keys) };
  });
  await deletePrivateFiles(container, files);
  return count;
}

/**
 * Builder leads (issue 610) follow the same rule and period (issue 1585): a closed lead is erased
 * like an erase request once its last update is older than the retention. The request number,
 * type, preferred date, package and status stay. Returns how many rows were erased.
 */
export async function eraseOldBuilderLeads(container: MedusaContainer, now = new Date()) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - CONTACT_TICKET_RETENTION_MONTHS);
  // `phone <> ''` skips rows already erased (an erase blanks the mobile).
  const { rows } = await pg.raw(
    `update builder_lead
        set name = 'Erased', phone = '', area = '', note = null, staff_note = null,
            updated_at = now()
      where status = 'closed' and updated_at < ? and phone <> '' and deleted_at is null
     returning id`,
    [cutoff.toISOString()],
  );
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
    logger.error(`[contact tickets] retention erase failed: ${failureOf(err)}`);
  }
  try {
    const n = await eraseOldBuilderLeads(container);
    if (n) {
      logger.info(
        `[builder leads] erased ${n} closed more than ${CONTACT_TICKET_RETENTION_MONTHS} months ago`,
      );
    }
  } catch (err) {
    logger.error(`[builder leads] retention erase failed: ${failureOf(err)}`);
  }
}

// 03:45 Asia/Dhaka (21:45 UTC); the servers run in UTC.
export const config = { name: "erase-old-contact-tickets", schedule: "45 21 * * *" };
