import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

/**
 * In the activity log entry (`after._changed`) of a change that took somebody's Owner access away:
 * another role, or the account switched off or deleted. They get an email (jobs/settings-notice.ts).
 */
export const OWNER_ENDED = "owner_ended";

/** An Owner's account was deleted; who did it is in the entry `users.delete`. */
export const OWNER_DELETED = "user.owner_deleted";

/** Whose Owner access ended since `since`, with the last entry of each person. */
export async function endedOwners(container: MedusaContainer, since: Date) {
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as {
    raw(
      sql: string,
      bindings: unknown[],
    ): Promise<{ rows: { id: string; user_id: string; action: string; created_at: Date }[] }>;
  };
  const { rows } = await pg.raw(
    `select distinct on (entity_id) id, entity_id as user_id, action, created_at
       from audit_entry
      where action in ('role.change', 'user.disable', '${OWNER_DELETED}') and created_at >= ?
        and jsonb_exists(after->'_changed', ?)
      order by entity_id, created_at desc`,
    [since, OWNER_ENDED],
  );
  return rows;
}
