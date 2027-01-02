import { MedusaError } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { connectorChanges } from "../../lib/connector-changes";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import type { ConnectorRow } from "../../modules/integrations/service";

type Input = { slug: string; field: string; actor: AuditActor };

const removeKeyStep = createStep(
  "remove-integration-connector-key",
  async ({ slug, field }: Input, { container }) => {
    const service = container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE);
    const row = await service.getRow(slug);
    if (!row?.credentials?.[field]) {
      throw new MedusaError(MedusaError.Types.NOT_FOUND, "This key is not saved.");
    }
    const credentials = Object.fromEntries(
      Object.entries(row.credentials).filter(([key]) => key !== field),
    );
    const previous: Omit<ConnectorRow, "slug"> = {
      id: row.id,
      settings: row.settings,
      credentials: row.credentials,
      last_test_at: row.last_test_at,
      last_test_ok: row.last_test_ok,
      last_test_message: row.last_test_message,
    };
    await service.replaceValues({
      id: row.id,
      settings: row.settings,
      credentials: Object.keys(credentials).length ? credentials : null,
      last_test_at: null,
      last_test_ok: null,
      last_test_message: null,
    });
    return new StepResponse(null, previous);
  },
  async (previous, { container }) => {
    if (!previous) return;
    await container.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE).replaceValues(previous);
  },
);

/** Removes one saved key of a connector and records it (the field's name only), fail-closed. */
export const removeConnectorKeyWorkflow = createWorkflow(
  "remove-integration-connector-key",
  (input: Input) => {
    const result = removeKeyStep(input);
    recordAuditStep(
      transform({ input }, ({ input }) => {
        const changed = connectorChanges(input.slug, null, {}, [input.field]);
        return {
          actor: input.actor,
          action: "integration.key_removed",
          entity_type: "integration_connector",
          entity_id: input.slug,
          after: { removed_field: input.field, ...(changed.length && { _changed: changed }) },
        };
      }),
    );
    return new WorkflowResponse(result);
  },
);
