import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  generateEntityId,
  MedusaError,
} from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../modules/integrations";
import type IntegrationsModuleService from "../modules/integrations/service";
import { recordAuditInTransaction, actorEmail, type AuditActor } from "./audit/record";
import { PRIVACY_CUSTOMER_ACTOR } from "./customer-credentials";
import { emailConfirmation } from "./email-confirmation";
import { sendBrevoEmail, type BrevoConfig, type EmailMessage } from "./email/brevo";
import { orderAlertRecipients, storeInfo } from "./email/order-emails";
import {
  renderDeletionDone,
  renderDeletionReceived,
  renderStaffDeletionRequest,
} from "./email/templates";
import type { DoneRequest } from "./personal-data";
import { adminAppUrl } from "./staff/invite-email";
import { failureOf } from "./db-failure";

// "Delete my account" is a request (issue 223): the customer asks, the Owner erases with the
// personal-data tool (lib/personal-data.ts). Nothing is deleted automatically. The table holds
// open requests only; each change and its activity-log entry commit together, with ids only.

type Row = Record<string, unknown>;
type Trx = {
  raw(sql: string, bindings: unknown[]): Promise<{ rows: Row[] }>;
};
type Pg = Trx & { transaction<T>(fn: (trx: Trx) => Promise<T>): Promise<T> };

const pgOf = (scope: MedusaContainer) =>
  scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

export type DeletionRequest = { id: string; created_at: string };

const present = (row: Row | undefined): DeletionRequest | null =>
  row ? { id: String(row.id), created_at: new Date(row.created_at as string).toISOString() } : null;

/** The customer's open request, or null. */
export async function openDeletionRequest(
  scope: MedusaContainer,
  customerId: string,
): Promise<DeletionRequest | null> {
  const { rows } = await pgOf(scope).raw(
    `select id, created_at from account_deletion_request
      where customer_id = ? and deleted_at is null`,
    [customerId],
  );
  return present(rows[0]);
}

/**
 * Opens a request, or returns the one that is open already (`created: false`). Null when the
 * account is erased or deleted.
 *
 * The row is inserted before the customer is read, so a request sent during an erase waits for it
 * and then finds `erased_at`; the erase takes the same two locks in the same order.
 */
export async function requestDeletion(
  scope: MedusaContainer,
  customerId: string,
  locale: "en" | "bn",
): Promise<{ request: DeletionRequest; created: boolean } | null> {
  // The open request can be withdrawn between the insert and the read: one more try.
  for (let attempt = 0; attempt < 2; attempt++) {
    const made = await pgOf(scope).transaction(async (trx) => {
      const { rows } = await trx.raw(
        `insert into account_deletion_request (id, customer_id, locale) values (?, ?, ?)
         on conflict (customer_id) where deleted_at is null do nothing
         returning id, created_at`,
        [generateEntityId(undefined, "acdel"), customerId, locale],
      );
      const request = present(rows[0]);
      if (!request) return null;
      const { rows: live } = await trx.raw(
        `select 1 from customer
          where id = ? and deleted_at is null and metadata->>'erased_at' is null for share`,
        [customerId],
      );
      if (!live.length) {
        await trx.raw(`delete from account_deletion_request where id = ?`, [request.id]);
        return "erased" as const;
      }
      await audit(trx, "customer.deletion_request", customerId, PRIVACY_CUSTOMER_ACTOR);
      return request;
    });
    if (made === "erased") return null;
    if (made) return { request: made, created: true };
    const open = await openDeletionRequest(scope, customerId);
    if (open) return { request: open, created: false };
  }
  throw new MedusaError(MedusaError.Types.CONFLICT, "The request changed. Try again.");
}

/** The customer takes the request back. False when none was open. */
export async function withdrawDeletion(scope: MedusaContainer, customerId: string) {
  return pgOf(scope).transaction(async (trx) => {
    const { rows } = await trx.raw(
      `delete from account_deletion_request where customer_id = ? and deleted_at is null
       returning id`,
      [customerId],
    );
    if (!rows.length) return false;
    await audit(trx, "customer.deletion_request.withdraw", customerId, PRIVACY_CUSTOMER_ACTOR);
    return true;
  });
}

/** The Owner closes a request without deleting anything. False when it is not open any more. */
export async function closeDeletion(scope: MedusaContainer, requestId: string, actor: AuditActor) {
  const email = await actorEmail(scope, actor.user_id);
  return pgOf(scope).transaction(async (trx) => {
    const { rows } = await trx.raw(
      `delete from account_deletion_request where id = ? and deleted_at is null
       returning customer_id`,
      [requestId],
    );
    if (!rows[0]) return false;
    const customerId = String(rows[0].customer_id);
    await audit(trx, "customer.deletion_request.close", customerId, actor, email);
    return true;
  });
}

const audit = (
  trx: Trx,
  action: string,
  customerId: string,
  actor: AuditActor,
  email: string | null = null,
) =>
  recordAuditInTransaction(
    trx,
    { actor, action, entity_type: "customer", entity_id: customerId },
    email,
  );

const emailConfig = async (scope: MedusaContainer) =>
  (await scope.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE).getConfig("email"))
    ?.values as unknown as BrevoConfig | undefined;

/**
 * Whether the customer can be emailed about their request: only at a confirmed address (issue
 * 1588), and with the email connector set up. `unconfirmed`: there is an address, not confirmed.
 */
export async function requestEmail(scope: MedusaContainer, customerId: string) {
  const { email, confirmed } = await emailConfirmation(scope, customerId);
  return {
    can_email: confirmed && !!(await emailConfig(scope)),
    unconfirmed: !!email && !confirmed,
  };
}

/**
 * After a new request: "received" to the customer's confirmed address, and a link to the
 * order-alert recipients (no customer details). Sent directly, so no address is stored. Never
 * throws: the request stands.
 */
export async function sendDeletionReceived(
  scope: MedusaContainer,
  customerId: string,
  locale: "en" | "bn",
) {
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  const attempt = async (what: string, send: () => Promise<unknown>) => {
    try {
      await send();
    } catch (err) {
      logger.warn(`deletion request: ${what} email failed: ${failureOf(err)}`);
    }
  };
  await attempt("customer and staff", async () => {
    const config = await emailConfig(scope);
    if (!config) return void logger.warn("deletion request: email connector is not configured");
    await attempt("customer", async () => {
      const { email, confirmed } = await emailConfirmation(scope, customerId);
      if (!email || !confirmed) return;
      await sendBrevoEmail(config, {
        to: [{ email }],
        ...renderDeletionReceived(locale, { store: await storeInfo(scope, locale) }),
        tags: ["customer-deletion-received"],
      });
    });
    await attempt("staff", async () => {
      const recipients = await orderAlertRecipients(scope);
      if (!recipients.length) return;
      await sendBrevoEmail(config, {
        to: recipients.map((email) => ({ email })),
        ...renderStaffDeletionRequest({
          store: await storeInfo(scope, "en"),
          url: adminAppUrl(process.env, `/customers/${customerId}`),
        }),
        tags: ["staff-deletion-request"],
      });
    });
  });
}

export type DoneEmail = "sent" | "failed" | "no_address" | "not_confirmed";

const DONE_RETRY_MS = [500, 1500];

/**
 * "Your data is deleted", to the confirmed address read before the erase. The account holds no
 * address any more, so the result goes back to the Owner. A timeout is not tried again: the email
 * may have gone out.
 */
export async function sendDeletionDone(
  scope: MedusaContainer,
  { email, confirmed, locale }: DoneRequest,
): Promise<DoneEmail> {
  const to = email?.trim();
  if (!to) return "no_address";
  if (!confirmed) return "not_confirmed";
  const logger = scope.resolve(ContainerRegistrationKeys.LOGGER);
  try {
    const config = await emailConfig(scope);
    if (!config) return "failed";
    const message: EmailMessage = {
      to: [{ email: to }],
      ...renderDeletionDone(locale, { store: await storeInfo(scope, locale) }),
      tags: ["customer-deletion-done"],
    };
    for (let attempt = 0; ; attempt++) {
      try {
        await sendBrevoEmail(config, message);
        return "sent";
      } catch (err) {
        const wait = DONE_RETRY_MS[attempt];
        if (wait === undefined || (err as Error).name === "TimeoutError") throw err;
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  } catch (err) {
    logger.warn(`deletion request: "done" email failed: ${failureOf(err)}`);
    return "failed";
  }
}
