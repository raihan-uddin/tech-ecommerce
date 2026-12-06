import { container as appContainer } from "@medusajs/framework";
import type { Logger, MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { PAYMENT_MARKS } from "../settings/schemas";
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

/**
 * The gateways a cart is offered in a region with these payment providers: switched on, and
 * enabled on the region. The one rule for the payment step and for what the shop says it
 * accepts (the footer's payment marks), so the two can never disagree.
 */
export async function offeredGateways(
  regionProviders: ({ id: string; is_enabled?: boolean } | null)[] | null | undefined,
) {
  const inRegion = new Set(
    (regionProviders ?? []).filter((p) => p && p.is_enabled !== false).map((p) => p!.id),
  );
  return (await enabledGateways()).filter((g) => inRegion.has(g.provider_id));
}

/**
 * What the footer may say about online payment (issue 945), worked out from the gateways the
 * checkout offers in the store's default region; nothing is stored. `payment_marks` in the
 * footer's order, `payment_gateway` the card gateway's name or null.
 */
export async function paymentMarks(container: MedusaContainer) {
  const [store] = await container.resolve(Modules.STORE).listStores({}, { take: 1 });
  const { data: regions } = store?.default_region_id
    ? await container.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: "region",
        fields: ["payment_providers.id", "payment_providers.is_enabled"],
        filters: { id: store.default_region_id },
      })
    : { data: [] };
  const offered = await offeredGateways(
    (regions[0] as { payment_providers?: { id: string; is_enabled?: boolean }[] } | undefined)
      ?.payment_providers,
  );
  const marks = new Set<string>(offered.flatMap((g) => g.marks));
  return {
    payment_marks: PAYMENT_MARKS.filter((m) => marks.has(m)),
    payment_gateway: offered.find((g) => g.card_gateway)?.card_gateway ?? null,
  };
}
