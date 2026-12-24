import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import { connectorDef } from "../../modules/integrations/catalog";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { revalidateStorefront } from "../settings/revalidate";

/** What the two admin routes that change a connector share: save, and remove a key. */

export async function connectorView(scope: MedusaContainer, slug: string) {
  const view = await scope.resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE).view(slug);
  if (!view) throw new MedusaError(MedusaError.Types.NOT_FOUND, "Unknown integration");
  return view;
}

/**
 * The storefront reads the GA4 id and the payment marks of the gateways switched on (issue 945)
 * via GET /store/settings/storefront (cache tag `settings`).
 */
export function refreshStorefront(scope: MedusaContainer, slug: string) {
  const category = connectorDef(slug)?.category;
  if (category === "analytics" || category === "payments") {
    void revalidateStorefront(["settings"], scope.resolve(ContainerRegistrationKeys.LOGGER));
  }
}
