import type { MedusaContainer } from "@medusajs/framework/types";
import {
  ContainerRegistrationKeys,
  generateEntityId,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils";
import { actorEmail, recordAuditInTransaction, type AuditActor } from "./audit/record";
import { withOrderMetadataLock } from "./order-metadata";
import { RETURN_ROW_FIELDS, returnState, type ReturnRow } from "./order-return";
import type { NotComing } from "./replacement-return";

/** Characters, as Postgres counts them (`return_notice_message_check`). */
export const RETURN_MESSAGE_MAX = 500;

// The admin has these in Bangla (KNOWN_BN in admin/lib/sdk.ts).
const TOO_LONG = "The message can have at most 500 characters.";
const NOT_FOR_THIS =
  "A message is only for a return the customer asked for, after it was declined or cancelled.";
const NOT_RECEIVED = "Only a return with received products can be marked as finished.";
const NO_REASON = "Choose why the rest will never arrive.";

/** Control and text-direction characters (not line breaks or tabs): a notice shows as typed. */
// eslint-disable-next-line no-control-regex -- removing these characters is the point
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/g;

/** The message as saved: hidden characters removed, then trimmed; empty is null. */
export function cleanNotice(message: string | null | undefined): string | null {
  return message?.replace(HIDDEN, "").trim() || null;
}

type Pg = {
  raw: (sql: string, bindings: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
  transaction: <T>(fn: (trx: Pg) => Promise<T>) => Promise<T>;
};

/**
 * `message`: text, or null to remove it. `finished`: staff are done, or not after all. `reason`: why
 * the rest of an exchange's or claim's old products does not come (issue 2003), for the log only.
 */
export type ReturnNoticeChange = {
  message?: string | null;
  finished?: boolean;
  reason?: NotComing;
};

/** The return with those core soft-deleted: `query.graph` leaves a declined request out. */
async function returnOf(container: MedusaContainer, returnId: string) {
  const [row] = (await container
    .resolve(Modules.ORDER)
    .listReturns(
      { id: returnId },
      { select: ["order_id", ...RETURN_ROW_FIELDS] as never, withDeleted: true, take: 1 },
    )) as unknown as (ReturnRow & { order_id: string })[];
  if (!row) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Return not found");
  return row;
}

/**
 * Saves what the customer reads about a return (issue 1835) and its audit entry, in one
 * transaction, under the order's lock: two of these saves never run at the same time. Medusa's own
 * routes do not take that lock, so its return may still be cancelled or received meanwhile.
 * It moves no money. The audit entry says that a message changed, never its text (the log cannot
 * be erased).
 */
export async function saveReturnNotice(
  container: MedusaContainer,
  returnId: string,
  change: ReturnNoticeChange,
  actor: AuditActor,
): Promise<{ return_id: string; message: string | null; finished: boolean }> {
  const text = cleanNotice(change.message);
  if (text && [...text].length > RETURN_MESSAGE_MAX) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, TOO_LONG);
  }
  const { order_id } = await returnOf(container, returnId);
  const email = await actorEmail(container, actor.user_id);
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

  return withOrderMetadataLock(container, order_id, async () => {
    const row = await returnOf(container, returnId);
    const { customer_id } = await container
      .resolve(Modules.ORDER)
      .retrieveOrder(order_id, { select: ["id", "customer_id"] });
    const state = returnState(row, customer_id ?? null);
    // Taking something back is always possible.
    if (text && state !== "declined" && state !== "closed") {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, NOT_FOR_THIS);
    }
    // The customer never reads about the return of an exchange or claim, so it has no state.
    const partOfReplacement =
      !!(row.exchange_id || row.claim_id) &&
      !row.canceled_at &&
      row.status === "partially_received";
    if (change.finished && state !== "received" && !partOfReplacement) {
      throw new MedusaError(MedusaError.Types.NOT_ALLOWED, NOT_RECEIVED);
    }
    if (change.finished && partOfReplacement && !change.reason) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, NO_REASON);
    }
    return pg.transaction(async (trx) => {
      const { rows } = await trx.raw(
        `select message, finished_at from return_notice where return_id = ? and deleted_at is null`,
        [returnId],
      );
      const had = {
        message: (rows[0]?.message as string | null | undefined) ?? null,
        finished: !!rows[0]?.finished_at,
      };
      const now = {
        message: change.message === undefined ? had.message : text,
        finished: change.finished ?? had.finished,
      };
      const newText = now.message !== had.message;
      const newFinish = now.finished !== had.finished;
      if (newText || newFinish) {
        // Only what changed, so a save that crossed this one keeps its part.
        await trx.raw(
          `insert into return_notice (id, return_id, message, finished_at)
           values (?, ?, ?, case when ? then now() end)
           on conflict (return_id) where deleted_at is null do update set
             ${newText ? "message = excluded.message," : ""}
             ${newFinish ? "finished_at = excluded.finished_at," : ""}
             updated_at = now()`,
          [generateEntityId(undefined, "retnot"), returnId, now.message, now.finished],
        );
        await recordAuditInTransaction(
          trx,
          {
            actor,
            action: "order.return_notice",
            entity_type: "order",
            entity_id: order_id,
            before: { message_given: had.message !== null, finished: had.finished },
            after: {
              return_id: returnId,
              message: !newText
                ? "unchanged"
                : now.message === null
                  ? "removed"
                  : had.message === null
                    ? "set"
                    : "changed",
              finished: now.finished,
              ...(change.reason && { reason: change.reason }),
            },
          },
          email,
        );
      }
      return { return_id: returnId, ...now };
    });
  });
}
