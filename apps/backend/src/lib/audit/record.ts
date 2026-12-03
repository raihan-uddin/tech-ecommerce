import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { createStep, StepResponse } from "@medusajs/framework/workflows-sdk";
import { AUDIT_LOG_MODULE } from "../../modules/audit-log";
import type AuditLogModuleService from "../../modules/audit-log/service";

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

/** Keys whose values never reach the audit log (passwords, tokens, API keys, secrets). */
const SECRET_KEY = /pass(word)?|secret|token|api_?key|credential|authorization|^key$/i;
export const MASK = "••••";

export function maskSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(maskSecrets);
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        SECRET_KEY.test(k) && v !== null && v !== undefined && v !== "" ? MASK : maskSecrets(v),
      ]),
    );
  }
  return value;
}

/** Writes one entry (secrets masked). Throws on failure: callers decide fail-closed or retry. */
export async function recordAudit(container: MedusaContainer, input: AuditInput) {
  const json = (v: unknown) =>
    v === undefined || v === null ? null : (maskSecrets(v) as Record<string, unknown>);
  return container.resolve<AuditLogModuleService>(AUDIT_LOG_MODULE).createAuditEntries({
    actor_user_id: input.actor.user_id,
    actor_role: input.actor.role,
    ip: input.actor.ip ?? null,
    user_agent: input.actor.user_agent?.slice(0, 512) ?? null,
    action: input.action,
    entity_type: input.entity_type,
    entity_id: input.entity_id ?? null,
    before: json(input.before),
    after: json(input.after),
    source: input.source ?? "medusa",
  });
}

export const AUDIT_RETRY_DELAYS_MS = [200, 1000, 5000];

/**
 * For core Medusa writes, which have already happened: retries, then raises an alert in the log
 * (`[audit] ALERT`, picked up by monitoring) instead of failing the request (#294 owner rule).
 */
export async function recordAuditWithRetry(
  container: MedusaContainer,
  input: AuditInput,
  delays = AUDIT_RETRY_DELAYS_MS,
): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      await recordAudit(container, input);
      return true;
    } catch (err) {
      if (attempt >= delays.length) {
        container
          .resolve(ContainerRegistrationKeys.LOGGER)
          .error(
            `[audit] ALERT: entry lost after ${attempt + 1} attempts: ${input.action} ` +
              `${input.entity_type} ${input.entity_id ?? ""} by ${input.actor.user_id ?? "system"}: ` +
              (err as Error).message,
          );
        return false;
      }
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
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
