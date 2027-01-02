/// <reference lib="es2024.string" /> // `toWellFormed`: newer than the ES2022 types
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, generateEntityId, Modules } from "@medusajs/framework/utils";
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk";
import { AUDIT_LOG_MODULE } from "../../modules/audit-log";
import type AuditLogModuleService from "../../modules/audit-log/service";
import { DEVELOPER_ROLE } from "../rbac/matrix";
import { RECORD_ID } from "../job-alerts";

/** Who did it. Built from the request by `auditActor()` (lib/audit/actor.ts). */
export type AuditActor = {
  user_id: string | null; // null = system
  role: string | null;
  ip?: string | null;
  user_agent?: string | null;
};

export type AuditInput = {
  actor: AuditActor;
  action: string; // e.g. price.update, stock.adjust, role.change, order.cancel
  entity_type: string;
  entity_id?: string | null;
  before?: unknown;
  after?: unknown;
  source?: "medusa" | "payload" | "system";
};

/** Activity log entries about support access itself: `breakglass.start`, `breakglass.end`. */
export const SUPPORT_ACCESS_ACTIONS = "breakglass.";

export const MASK = "••••";

/**
 * Words that mark a key as secret (security review M3). Keys are split into words on `-`, `_`
 * and camelCase, so `api-key`, `access_key_id`, `privateKey`, `signing_key`, `otp` and `pin`
 * match, while `shipping_address` (which contains "pin") does not.
 */
const SECRET_WORDS = new Set([
  "key",
  "apikey",
  "secret",
  "token",
  "credential",
  "credentials",
  "auth",
  "authorization",
  "authorisation",
  "signature",
  "private",
  "otp",
  "pin",
  "cvv",
  "cookie",
  "session",
]);

/**
 * Fragments that mark a key as secret wherever they appear in a word (#663 re-test A1):
 * `clientsecret`, `accesstoken`, `oauth`, `dbpwd`, `bearertoken`, `jwt`. Short words like `key` and
 * `pin` stay whole-word only, so `monkey` and `shipping_*` are kept.
 */
const SECRET_FRAGMENTS = [
  "secret",
  "token",
  "apikey",
  "privatekey",
  "auth",
  "pwd",
  "bearer",
  "jwt",
];

/**
 * Medusa ids (`iitem_01J…`), alone or joined by `:` (`<item id>:<location id>`), are map keys, not
 * field names. A random ULID can contain `pwd` or `jwt`, so such keys are never secret (#1135).
 */
const ID_KEY = /^[a-z]+_[0-9A-Z]{26}(:[a-z]+_[0-9A-Z]{26})*$/;

export function isSecretKey(key: string): boolean {
  if (ID_KEY.test(key)) return false;
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[-_\s.]+/)
    .filter(Boolean);
  return words.some(
    (w) =>
      SECRET_WORDS.has(w) || w.startsWith("pass") || SECRET_FRAGMENTS.some((f) => w.includes(f)),
  );
}

const NUL = String.fromCharCode(0);
/** Text that Postgres json can store: without NUL and without half of a surrogate pair. */
const storableText = (text: string) => text.replaceAll(NUL, "").toWellFormed();

/** What stands for the rest of a link that `stripUrlQuery` left out. */
export const LEFT_OUT = "?…";

/** `https://x/cb?token=…#frag` → `https://x/cb?…`: query strings often carry tokens (A1). */
function stripUrlQuery(value: string): string {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value.replace(/[?#].+$/s, LEFT_OUT) : value;
}

/**
 * Masks secret values, strips query strings from URL values and what Postgres json cannot store
 * (`storableText`, H2).
 */
export function maskSecrets(value: unknown): unknown {
  if (typeof value === "string") return stripUrlQuery(storableText(value));
  if (Array.isArray(value)) return value.map(maskSecrets);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        storableText(k),
        isSecretKey(k) && v !== null && v !== undefined && v !== "" ? MASK : maskSecrets(v),
      ]),
    );
  }
  return value;
}

/** Largest stored `before` / `after` (JSON characters); bigger values are cut and flagged. */
export const MAX_STORED_JSON = 16 * 1024;

function storable(v: unknown): Record<string, unknown> | null {
  if (v === undefined || v === null) return null;
  const masked = maskSecrets(v);
  const json = JSON.stringify(masked);
  if (json.length > MAX_STORED_JSON) {
    return {
      _truncated: true,
      _size: json.length,
      head: json.slice(0, MAX_STORED_JSON).toWellFormed(),
      // Names only; the email about a changed setting needs them (lib/settings-notice.ts).
      ...(Array.isArray((masked as { _changed?: unknown })._changed) && {
        _changed: (masked as { _changed: unknown })._changed,
      }),
    };
  }
  return (typeof masked === "object" ? masked : { value: masked }) as Record<string, unknown>;
}

/** The staff member's email at write time; null for the system or a user that is gone. */
export async function actorEmail(container: MedusaContainer, userId: string | null) {
  if (!userId) return null;
  const [user] = await container
    .resolve(Modules.USER)
    .listUsers({ id: userId }, { select: ["email"], take: 1 });
  return user?.email ?? null;
}

function entryOf(input: AuditInput, actorEmail: string | null) {
  return {
    actor_user_id: input.actor.user_id,
    actor_email: actorEmail,
    actor_role: input.actor.role,
    // Support access (issue 291): its start and end, and everything done by a Developer account.
    breakglass:
      input.actor.role === DEVELOPER_ROLE || input.action.startsWith(SUPPORT_ACCESS_ACTIONS),
    ip: input.actor.ip ?? null,
    user_agent: input.actor.user_agent?.slice(0, 512) ?? null,
    action: input.action,
    entity_type: input.entity_type,
    entity_id: (input.entity_id && storableText(input.entity_id)) ?? null,
    before: storable(input.before),
    after: storable(input.after),
    source: input.source ?? "medusa",
  };
}

/** Writes one entry (secrets masked). Throws on failure: callers decide fail-closed or retry. */
export async function recordAudit(container: MedusaContainer, input: AuditInput) {
  return container
    .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
    .createAuditEntries(entryOf(input, await actorEmail(container, input.actor.user_id)));
}

/**
 * Writes one entry inside the caller's database transaction (`trx` from the PG connection), so the
 * entry and the change it records commit or roll back together (issue 789). There is no
 * email lookup in here: for a staff member pass `actorEmail`, read before the transaction. The chain trigger fills chain_seq and hash.
 */
export async function recordAuditInTransaction(
  trx: { raw(sql: string, bindings: unknown[]): Promise<unknown> },
  input: AuditInput,
  email: string | null = null,
  /** A fixed id makes the change it records happen once: the second entry is refused. */
  id = generateEntityId(undefined, "audit"),
) {
  const e = entryOf(input, email);
  await trx.raw(
    `insert into audit_entry (id, actor_user_id, actor_email, actor_role, breakglass, ip, user_agent,
       action, entity_type, entity_id, before, after, source)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?::jsonb, ?)`,
    [
      id,
      e.actor_user_id,
      e.actor_email,
      e.actor_role,
      e.breakglass,
      e.ip,
      e.user_agent,
      e.action,
      e.entity_type,
      e.entity_id,
      e.before === null ? null : JSON.stringify(e.before),
      e.after === null ? null : JSON.stringify(e.after),
      e.source,
    ],
  );
}

/** Many entries by one actor in one write (a stock count batch, #318). Throws on failure. */
export async function recordAudits(
  container: MedusaContainer,
  actor: AuditActor,
  inputs: Omit<AuditInput, "actor">[],
) {
  if (!inputs.length) return [];
  const email = await actorEmail(container, actor.user_id);
  return container
    .resolve<AuditLogModuleService>(AUDIT_LOG_MODULE)
    .createAuditEntries(inputs.map((i) => entryOf({ ...i, actor }, email)));
}

/** Longer than any id of ours, also two joined by ":". */
const MAX_ENTITY_ID = 100;

export const AUDIT_RETRY_DELAYS_MS = [200, 1000, 5000];

/**
 * For core Medusa writes, which have already happened: retries; if the full entry still cannot
 * be stored (e.g. data Postgres rejects), writes a minimal entry without before/after; only if
 * that fails too, raises an alert in the log (`[audit] ALERT`, no values) instead of failing the
 * request (#294 owner rule, security review H2). `onRetry` is called when a try has failed and
 * another will follow after a wait.
 */
export const recordAuditWithRetry = (
  container: MedusaContainer,
  input: AuditInput,
  delays = AUDIT_RETRY_DELAYS_MS,
  onRetry?: () => void,
) => auditRowsWithRetry(container, [input], delays, onRetry);

/** The same for one save with several entries by one person: all of them, or none (#2443). */
export async function auditRowsWithRetry(
  container: MedusaContainer,
  inputs: AuditInput[],
  delays = AUDIT_RETRY_DELAYS_MS,
  onRetry?: () => void,
): Promise<"stored" | "minimal" | "lost"> {
  const [input] = inputs as [AuditInput];
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      await recordAudits(container, input.actor, inputs);
      return "stored";
    } catch {
      onRetry?.();
      if (attempt < delays.length) await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
  try {
    await recordAudits(
      container,
      input.actor,
      inputs.map((i) => ({
        ...i,
        // A very long id (it can come from the path) may be why: it does not fit the index.
        entity_id: i.entity_id && i.entity_id.length > MAX_ENTITY_ID ? null : i.entity_id,
        before: null,
        after: { _unstorable: true },
      })),
    );
    return "minimal";
  } catch (err) {
    // infra/scripts/log-alerts.sh emails this line (at most hourly): the action, the record id
    // (when all entries are about one record) and the number of entries only. An id that does not look like one (it can come from the path) is left out. The rest
    // is for the server log. Nothing here needs the database, so it cannot fail for the same
    // reason or loop.
    const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
    const id = (inputs.every((i) => i.entity_id === input.entity_id) && input.entity_id) || "";
    logger.error(
      `[audit] ALERT: entry lost after ${delays.length + 2} attempts: action=${input.action} ` +
        `id=${id.split(":").every((part) => RECORD_ID.test(part)) ? id : "none"} ` +
        `entries=${inputs.length}`,
    );
    logger.warn(
      `[audit] lost entry: action=${input.action} entity_type=${input.entity_type} ` +
        `actor=${input.actor.user_id ?? "system"} error=${(err as Error).name}`,
    );
    return "lost";
  }
}

/**
 * Workflow step for our own modules: the entry is written inside the workflow, so if it cannot
 * be written the workflow fails and earlier steps are compensated (fail-closed). Put it last.
 */
export const recordAuditStep = createStep(
  "record-audit",
  async (input: AuditInput, { container }) => {
    const entry = await recordAudit(container, input);
    return new StepResponse(entry.id);
  },
);
