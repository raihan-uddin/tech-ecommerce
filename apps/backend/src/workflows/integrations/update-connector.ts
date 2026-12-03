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
import { connectorDef } from "../../modules/integrations/catalog";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { mergeCredentials, readCredentials } from "../../modules/integrations/service";

export type ConnectorPatch = {
  enabled?: boolean;
  environment?: "sandbox" | "live";
  settings?: Record<string, unknown>;
  credentials?: Record<string, string | null>;
};

type Input = { slug: string; patch: ConnectorPatch; actor: AuditActor };

const invalid = (msg: string) => new MedusaError(MedusaError.Types.INVALID_DATA, msg);

const saveConnectorStep = createStep(
  "save-integration-connector",
  async ({ slug, patch }: Input, { container }) => {
    const def = connectorDef(slug);
    if (!def) throw new MedusaError(MedusaError.Types.NOT_FOUND, `Unknown integration: ${slug}`);
    const unknown = Object.keys(patch.credentials ?? {}).filter((f) => !def.secrets.includes(f));
    if (unknown.length) throw invalid(`Unknown secret field(s): ${unknown.join(", ")}`);

    const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
    const row = await service.getRow(slug);

    // Settings merge field by field; a null value removes the field.
    const merged = Object.fromEntries(
      Object.entries({ ...(row?.settings ?? {}), ...(patch.settings ?? {}) }).filter(
        ([, v]) => v !== null,
      ),
    );
    const parsed = def.settings.safeParse(merged);
    if (!parsed.success) throw invalid(z.prettifyError(parsed.error));

    const { next: creds, changed } = mergeCredentials(readCredentials(row), patch.credentials);
    const enabled = patch.enabled ?? row?.enabled ?? false;
    if (enabled && !def.secrets.every((f) => creds[f])) {
      throw invalid(`Set ${def.secrets.join(", ")} before switching ${slug} on.`);
    }

    const data = {
      environment: patch.environment ?? row?.environment ?? "sandbox",
      enabled,
      settings: parsed.data,
      credentials: Object.keys(creds).length ? encryptJson(creds) : null,
      // A changed key or environment makes the last test result stale.
      ...((changed.length || (patch.environment && patch.environment !== row?.environment)) && {
        last_test_at: null,
        last_test_ok: null,
        last_test_message: null,
      }),
    };
    const previous = row && {
      environment: row.environment,
      enabled: row.enabled,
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
        before: previous && {
          enabled: previous.enabled,
          environment: previous.environment,
          settings: previous.settings,
        },
        after: { enabled, environment: data.environment, settings: parsed.data },
        rotated_fields: changed, // names only; "credential" keys would be masked by the audit log
      },
      { id: saved.id, slug, previous },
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
