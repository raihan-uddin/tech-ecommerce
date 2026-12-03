import { container as appContainer } from "@medusajs/framework";
import { INTEGRATIONS_MODULE } from "../../modules/integrations";
import type IntegrationsModuleService from "../../modules/integrations/service";
import { GATEWAYS, type GatewaySlug } from "./gateways";

export type GatewayConfig = {
  enabled: boolean;
  mode: "sandbox" | "live";
  values: Record<string, string>;
};

/**
 * A gateway's decrypted keys from the integrations store, or null until every required key is
 * saved. Read on every call, so a change in admin applies at once. A payment provider only sees
 * its own module's container, so the store is read from the app container. Server code only.
 */
export async function gatewayConfig(slug: GatewaySlug): Promise<GatewayConfig | null> {
  const config = await appContainer
    .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
    .getConfig(slug);
  if (!config) return null;
  return {
    enabled: config.values.enabled === "on",
    mode: config.values.mode === "live" ? "live" : "sandbox",
    values: config.values,
  };
}

/** The gateways the checkout may offer now: switched on, with every key saved. */
export async function enabledGateways() {
  const configs = await Promise.all(GATEWAYS.map((g) => gatewayConfig(g.slug)));
  return GATEWAYS.filter((_, i) => configs[i]?.enabled);
}
