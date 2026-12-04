import { container as appContainer } from "@medusajs/framework";
import type { Logger } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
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
  let config: Awaited<ReturnType<IntegrationsModuleService["getConfig"]>>;
  try {
    config = await appContainer
      .resolve<IntegrationsModuleService>(INTEGRATIONS_MODULE)
      .getConfig(slug);
  } catch {
    // Keys that cannot be read (e.g. a wrong settings encryption key) switch the gateway off;
    // they must never take cash on delivery down with them.
    appContainer
      .resolve<Logger>(ContainerRegistrationKeys.LOGGER)
      .error(`[payments] ${slug}: saved keys cannot be read, the gateway is off`);
    return null;
  }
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
