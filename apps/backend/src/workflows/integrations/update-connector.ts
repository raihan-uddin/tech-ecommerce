import { MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { connectorDef } from "../../modules/integrations/catalog";
import type IntegrationsModuleService from "../../modules/integrations/service";
import type { Envelopes, Values } from "../../modules/integrations/service";

/**
 * Input is already validated and encrypted by `prepareValues` (route): `secrets` holds only
 * envelopes, so no plain secret is ever stored with the workflow's state.
 */
type Input = {
  slug: string;
  settings: Record<string, string | null>; // null = clear
  secrets: Envelopes; // only the secrets being replaced
  actor: AuditActor;
};

const saveConnectorStep = createStep(
  "save-integration-connector",
  async ({ slug, settings, secrets }: Input, { container }) => {
    if (!connectorDef(slug)) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, `Unknown integration: ${slug}`);
    }
    const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
    const row = await service.getRow(slug);

    const before: Values = row?.settings ?? {};
    const nextSettings: Values = { ...before };
    for (const [k, v] of Object.entries(settings)) {
      if (v === null) delete nextSettings[k];
      else nextSettings[k] = v;
    }
    const changedSettings = [
      ...new Set([...Object.keys(before), ...Object.keys(nextSettings)]),
    ].filter((k) => before[k] !== nextSettings[k]);
    const rotated = Object.keys(secrets);
    const credentials = { ...(row?.credentials ?? {}), ...secrets };

    const data = {
      settings: nextSettings,
      credentials: Object.keys(credentials).length ? credentials : null,
      // A changed key or setting makes the last test result stale.
      ...((changedSettings.length || rotated.length) && {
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
      // Names only for secrets: the audit log never sees a secret or its ciphertext.
      { slug, before: row?.settings ?? null, after: nextSettings, rotated_fields: rotated },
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
