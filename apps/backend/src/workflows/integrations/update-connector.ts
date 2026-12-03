import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { encryptJson } from "../../lib/secrets/encryption";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { connectorDef, type ConnectorDef } from "../../modules/integrations/catalog";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { readCredentials, type Values } from "../../modules/integrations/service";

type Input = { slug: string; values: Values; actor: AuditActor };

/**
 * Applies `{values}` from the admin screen. A blank secret keeps the stored one; a blank
 * non-secret field clears it. Returns the next settings and secrets, and what changed.
 */
export function applyValues(
  def: ConnectorDef,
  current: { settings: Values; secrets: Values },
  values: Values,
): { settings: Values; secrets: Values; changed: string[]; errors: string[] } {
  const settings = { ...current.settings };
  const secrets = { ...current.secrets };
  const changed: string[] = [];
  const errors: string[] = [];
  for (const [key, raw] of Object.entries(values)) {
    const field = def.fields.find((f) => f.key === key);
    if (!field) {
      errors.push(`${key}: unknown field`);
      continue;
    }
    const value = raw.trim();
    const target = field.secret ? secrets : settings;
    if (!value) {
      if (field.secret) continue; // blank secret = keep
      if (key in target) changed.push(key);
      delete target[key];
      continue;
    }
    const parsed = field.schema.safeParse(value);
    if (!parsed.success) {
      errors.push(`${key}: ${z.prettifyError(parsed.error)}`);
      continue;
    }
    if (target[key] !== parsed.data) changed.push(key);
    target[key] = parsed.data;
  }
  return { settings, secrets, changed, errors };
}

const saveConnectorStep = createStep(
  "save-integration-connector",
  async ({ slug, values }: Input, { container }) => {
    const def = connectorDef(slug);
    if (!def) throw new MedusaError(MedusaError.Types.NOT_FOUND, `Unknown integration: ${slug}`);
    const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
    const row = await service.getRow(slug);

    const next = applyValues(
      def,
      { settings: row?.settings ?? {}, secrets: readCredentials(row) },
      values,
    );
    if (next.errors.length) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, next.errors.join("; "));
    }
    const isSecret = (k: string) => !!def.fields.find((f) => f.key === k)?.secret;

    const data = {
      settings: next.settings,
      credentials: Object.keys(next.secrets).length ? encryptJson(next.secrets) : null,
      // A changed key or setting makes the last test result stale.
      ...(next.changed.length && {
        last_test_at: null,
        last_test_ok: null,
        last_test_message: null,
      }),
    };
    const previous = row && {
      settings: row.settings,
      credentials: row.credentials,
      last_test_at: row.last_test_at,
      last_test_ok: row.last_test_ok,
      last_test_message: row.last_test_message,
    };
    const saved = row
      ? await service.updateIntegrationConnectors({ id: row.id, ...data })
      : await service.createIntegrationConnectors({ slug, ...data });
    return new StepResponse(
      {
        slug,
        before: row?.settings ?? null,
        after: next.settings,
        // Names only: the audit log never sees a secret value.
        rotated_fields: next.changed.filter(isSecret),
      },
      { id: saved.id, previous },
    );
  },
  async (undo, { container }) => {
    if (!undo) return;
    const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
    if (undo.previous) await service.updateIntegrationConnectors({ id: undo.id, ...undo.previous });
    else await service.deleteIntegrationConnectors(undo.id);
  },
);

/** Saves a connector and records who changed what (field names only for secrets), fail-closed. */
export const updateConnectorWorkflow = createWorkflow(
  "update-integration-connector",
  (input: Input) => {
    const result = saveConnectorStep(input);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => ({
        actor: input.actor,
        action: "integration.update",
        entity_type: "integration_connector",
        entity_id: result.slug,
        before: result.before,
        after: { ...result.after, rotated_fields: result.rotated_fields },
      })),
    );
    return new WorkflowResponse(result);
  },
);
