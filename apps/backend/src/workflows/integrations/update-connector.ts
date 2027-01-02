import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import {
  createStep,
  createWorkflow,
  StepResponse,
  transform,
  WorkflowResponse,
} from "@medusajs/framework/workflows-sdk";
import { recordAuditStep, type AuditActor } from "../../lib/audit/record";
import { connectorChanges } from "../../lib/connector-changes";
import { gatewayConfig } from "../../lib/payments/gateway-config";
import { GATEWAYS } from "../../lib/payments/gateways";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { connectorDef } from "../../modules/integrations/catalog";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { withPatch, type Envelopes, type Values } from "../../modules/integrations/service";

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
    const nextSettings = withPatch(before, settings);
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
      ? await service.replaceValues({ id: row.id, ...data })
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
    if (undo.previous) await service.replaceValues({ id: undo.id, ...undo.previous });
    else await service.deleteIntegrationConnectors(undo.id);
  },
);

/**
 * Medusa only lets a cart pay with a provider that is linked to its region. A gateway (#494) is
 * linked the first time it is switched on with its keys saved, so an installation that never
 * turned it on refuses it in core as well. Switching off leaves the link: the gateway is then
 * hidden and cannot start a payment, but a shopper who already paid still gets their order.
 */
const offerGatewayStep = createStep(
  "offer-payment-gateway-in-regions",
  async (slug: string, { container }) => {
    const gateway = GATEWAYS.find((g) => g.slug === slug);
    if (!gateway || !(await gatewayConfig(gateway.slug))?.enabled) return new StepResponse([]);
    const { data: regions } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "region",
      fields: ["id", "payment_providers.id"],
    });
    const links = (regions as { id: string; payment_providers?: ({ id: string } | null)[] }[])
      .filter((r) => !r.payment_providers?.some((p) => p?.id === gateway.provider_id))
      .map((r) => ({
        [Modules.REGION]: { region_id: r.id },
        [Modules.PAYMENT]: { payment_provider_id: gateway.provider_id },
      }));
    if (links.length) await container.resolve(ContainerRegistrationKeys.LINK).create(links);
    return new StepResponse(links, links);
  },
  async (links, { container }) => {
    if (links?.length) await container.resolve(ContainerRegistrationKeys.LINK).dismiss(links);
  },
);

/** Saves a connector and records who changed what (field names only for secrets), fail-closed. */
export const updateConnectorWorkflow = createWorkflow(
  "update-integration-connector",
  (input: Input) => {
    const result = saveConnectorStep(input);
    offerGatewayStep(result.slug);
    recordAuditStep(
      transform({ input, result }, ({ input, result }) => {
        const { slug, before, after, rotated_fields } = result;
        // For the email to the Owners (jobs/settings-notice.ts).
        const changed = connectorChanges(slug, before, after, rotated_fields);
        return {
          actor: input.actor,
          action: "integration.update",
          entity_type: "integration_connector",
          entity_id: slug,
          before,
          after: { ...after, rotated_fields, ...(changed.length && { _changed: changed }) },
        };
      }),
    );
    return new WorkflowResponse(result);
  },
);
