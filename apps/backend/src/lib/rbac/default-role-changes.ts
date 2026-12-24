import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId } from "@medusajs/framework/utils";
import { recordAuditInTransaction, type AuditInput } from "../audit/record";
import { MATRIX, type Matrix } from "./matrix";

/**
 * One change to the default roles, for shops that are already installed (issue 2023). The store
 * set-up writes the default roles once; after that a shop gets a change to them only through a
 * step like this. Each step is a file in `src/migration-scripts`: `medusa db:migrate`, which every
 * deploy runs, runs each file once per installation and keeps the list in `script_migrations`.
 *
 * A step names only the rights that changed, and touches no other right: what a shop took away
 * from a role stays away, unless a step names that very right.
 *
 * Never change, rename or reuse a step file that has been released: always add a new one. Medusa
 * remembers a finished step by its file name. A right added to an old file never reaches the
 * shops that ran it, and a renamed file runs again.
 *
 * A new shop runs the steps before its store set-up: they find no roles and count as finished,
 * and the set-up then writes today's rights.
 */
export type DefaultRoleChange = {
  /** Shown in the deploy output and kept in the activity log. */
  id: string;
  /** role key → rights the defaults gained. */
  add?: Record<string, string[]>;
  /** role key → rights the defaults lost. */
  remove?: Record<string, string[]>;
};

export type DefaultRoleChangeResult = {
  role: string;
  added: string[];
  removed: string[];
  /** Named by the step, but today's defaults say otherwise: left as it is. */
  skipped: string[];
};

type Row = Record<string, unknown>;
type Trx = { raw(sql: string, bindings: unknown[]): Promise<{ rows: Row[] }> };
type Pg = Trx & { transaction<T>(fn: (trx: Trx) => Promise<T>): Promise<T> };

/** What a step does to a role that has `have`, under today's defaults `now`. No writes. */
export function planDefaultRoleChange(
  change: DefaultRoleChange,
  role: string,
  have: string[],
  now: string[],
): Omit<DefaultRoleChangeResult, "role"> {
  const has = new Set(have);
  const allowed = new Set(now);
  const wantAdd = change.add?.[role] ?? [];
  const wantRemove = change.remove?.[role] ?? [];
  return {
    // Never a right that today's defaults do not give this role: a right of the Owner only
    // cannot reach another role through a step.
    added: wantAdd.filter((k) => allowed.has(k) && !has.has(k)).sort(),
    // Never a right that today's defaults give this role again.
    removed: wantRemove.filter((k) => !allowed.has(k) && has.has(k)).sort(),
    skipped: [
      ...wantAdd.filter((k) => !allowed.has(k)),
      ...wantRemove.filter((k) => allowed.has(k)),
    ].sort(),
  };
}

/**
 * Applies one step to the shop's default roles. Roles the shop made itself (`is_default` false,
 * whatever their key or name) are never read or written. All roles of the step and their
 * activity log entries are written in one database transaction: all of it or nothing. A role
 * that needs no change gets no entry.
 */
export async function applyDefaultRoleChange(
  container: MedusaContainer,
  change: DefaultRoleChange,
  matrix: Matrix = MATRIX,
): Promise<DefaultRoleChangeResult[]> {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const pg = container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
  const keys = [
    ...new Set([...Object.keys(change.add ?? {}), ...Object.keys(change.remove ?? {})]),
  ];

  const results = await pg.transaction(async (trx) => {
    // The row locks make a second run of the same step wait, and then find nothing to do.
    const { rows: roles } = await trx.raw(
      `select id, key from staff_role
        where key = any(?) and is_default and deleted_at is null
        order by key for update`,
      [keys],
    );
    const out: DefaultRoleChangeResult[] = [];
    const entries: AuditInput[] = [];
    for (const role of roles as { id: string; key: string }[]) {
      const { rows } = await trx.raw(
        `select permission_key from staff_role_permission
          where role_id = ? and deleted_at is null order by permission_key`,
        [role.id],
      );
      const before = rows.map((r) => r.permission_key as string);
      const plan = planDefaultRoleChange(
        change,
        role.key,
        before,
        matrix.roles[role.key]?.permissions ?? [],
      );
      out.push({ role: role.key, ...plan });
      if (!plan.added.length && !plan.removed.length) continue;

      for (const key of plan.added) {
        await trx.raw(
          `insert into staff_role_permission (id, role_id, permission_key) values (?, ?, ?)`,
          [generateEntityId(undefined, "srperm"), role.id, key],
        );
      }
      if (plan.removed.length) {
        await trx.raw(
          `delete from staff_role_permission
            where role_id = ? and permission_key = any(?) and deleted_at is null`,
          [role.id, plan.removed],
        );
      }
      const after = [...before.filter((k) => !plan.removed.includes(k)), ...plan.added].sort();
      entries.push({
        actor: { user_id: null, role: null },
        action: "role.defaults_update",
        entity_type: "role",
        entity_id: role.key,
        before: { permissions: before },
        after: { permissions: after, step: change.id, added: plan.added, removed: plan.removed },
        source: "system",
      });
    }
    // Last, after every role is written: an entry takes the activity log's shop-wide lock, and
    // that is then held for the shortest time and always after the role locks.
    for (const entry of entries) await recordAuditInTransaction(trx, entry);
    return out;
  });

  // Role keys and right keys only: this goes to the deploy output.
  const changed = results.filter((r) => r.added.length || r.removed.length);
  for (const r of changed) {
    const parts = [
      r.added.length ? `added ${r.added.join(", ")}` : "",
      r.removed.length ? `removed ${r.removed.join(", ")}` : "",
    ].filter(Boolean);
    logger.info(`[roles] ${change.id}: ${r.role}: ${parts.join("; ")}`);
  }
  for (const r of results.filter((x) => x.skipped.length)) {
    logger.info(
      `[roles] ${change.id}: ${r.role}: left as it is (today's defaults differ): ${r.skipped.join(", ")}`,
    );
  }
  if (!changed.length) logger.info(`[roles] ${change.id}: nothing to change`);
  return results;
}
