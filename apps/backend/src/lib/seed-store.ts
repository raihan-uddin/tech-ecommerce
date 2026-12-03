import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  createApiKeysWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  createShippingOptionsWorkflow,
  createShippingProfilesWorkflow,
  createStockLocationsWorkflow,
  createTaxRegionsWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
  updateStoresWorkflow,
} from "@medusajs/medusa/core-flows";

/**
 * The part of a validated client.json (`loadClient()` from @technova/clients) the seed reads.
 * Declared here because the backend is CommonJS and @technova/clients is TypeScript ESM: the
 * script loads it at runtime (src/lib/client.ts), and tsc cannot import its types directly.
 */
export type SeedClient = {
  id: string;
  legalName: string;
  seed: {
    tax: { vatRatePct: number; pricesIncludeTax: boolean };
    delivery: { insideDhaka: number; outsideDhaka: number };
    showrooms: {
      name: string;
      address: { street: string; locality: string; country: string };
      phone?: string;
      openingHours?: string;
      pickup: boolean;
    }[];
  };
};

/**
 * Store set-up for one client installation (#275, #276, #627, #625), from clients/<id>/client.json.
 *
 * Idempotent and non-destructive: every record carries a `seed_key` (in metadata, or a fixed
 * name where the model has no metadata) and is created only when missing. A second run changes
 * nothing, and staff edits made in the admin (names, fees, VAT rate) are never overwritten.
 */

export const CURRENCY = "bdt";
export const COUNTRY = "bd";
export const PAYMENT_PROVIDERS = ["pp_system_default", "pp_showroom_default"]; // COD, pay at showroom
const FULFILLMENT_PROVIDER = "manual_manual";
const DELIVERY_SET = "Home delivery";
const PICKUP_SET_PREFIX = "Store pickup";
const PUBLISHABLE_KEY_TITLE = "Web storefront";

export type SeedStoreResult = {
  created: string[];
  salesChannelId: string;
  regionId: string;
  locationIds: string[];
  publishableKey: string;
};

type Meta = Record<string, unknown> | null | undefined;
const hasKey = (key: string) => (r: { metadata?: Meta }) => r.metadata?.seed_key === key;

export function locationKey(name: string): string {
  return `location:${name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")}`;
}

export async function seedStore(
  container: MedusaContainer,
  client: SeedClient,
): Promise<SeedStoreResult> {
  const link = container.resolve(ContainerRegistrationKeys.LINK);
  const salesChannels = container.resolve(Modules.SALES_CHANNEL);
  const regions = container.resolve(Modules.REGION);
  const taxes = container.resolve(Modules.TAX);
  const stores = container.resolve(Modules.STORE);
  const locations = container.resolve(Modules.STOCK_LOCATION);
  const fulfillment = container.resolve(Modules.FULFILLMENT);
  const apiKeys = container.resolve(Modules.API_KEY);
  const created: string[] = [];
  const { tax, delivery, showrooms } = client.seed;

  // Sales channel "Web" (the storefront).
  let web = (await salesChannels.listSalesChannels({})).find(hasKey("web"));
  if (!web) {
    const { result } = await createSalesChannelsWorkflow(container).run({
      input: {
        // `metadata` is a column on sales_channel but missing from CreateSalesChannelDTO.
        salesChannelsData: [
          {
            name: "Web",
            description: "Online storefront",
            metadata: { seed_key: "web" },
          } as { name: string; description: string },
        ],
      },
    });
    web = result[0]!;
    created.push("sales_channel:web");
  }

  // Region Bangladesh in BDT, tax-inclusive prices, COD + pay at showroom.
  let region = (await regions.listRegions({})).find(hasKey("bd"));
  if (!region) {
    const { result } = await createRegionsWorkflow(container).run({
      input: {
        regions: [
          {
            name: "Bangladesh",
            currency_code: CURRENCY,
            countries: [COUNTRY],
            automatic_taxes: true,
            is_tax_inclusive: tax.pricesIncludeTax,
            payment_providers: PAYMENT_PROVIDERS,
            metadata: { seed_key: "bd" },
          },
        ],
      },
    });
    region = result[0]!;
    created.push("region:bd");
  }

  // Tax region BD with the VAT rate from client.json (0 % until the client confirms).
  const taxRegions = await taxes.listTaxRegions({ country_code: COUNTRY });
  if (!taxRegions.length) {
    await createTaxRegionsWorkflow(container).run({
      input: [
        {
          country_code: COUNTRY,
          provider_id: "tp_system",
          default_tax_rate: { name: "VAT", code: "vat", rate: tax.vatRatePct },
        },
      ],
    });
    created.push("tax_region:bd");
  }

  // Stock locations (showrooms), linked to the Web channel and the manual fulfilment provider.
  const existingLocations = await locations.listStockLocations({});
  const locationIds: string[] = [];
  for (const showroom of showrooms) {
    const key = locationKey(showroom.name);
    let location = existingLocations.find(hasKey(key));
    if (!location) {
      const { result } = await createStockLocationsWorkflow(container).run({
        input: {
          locations: [
            {
              name: showroom.name,
              address: {
                address_1: showroom.address.street,
                city: showroom.address.locality,
                country_code: showroom.address.country.toLowerCase(),
                phone: showroom.phone,
              },
              metadata: {
                seed_key: key,
                phone: showroom.phone ?? null,
                opening_hours: showroom.openingHours ?? null,
                is_pickup_point: showroom.pickup,
              },
            },
          ],
        },
      });
      location = result[0]!;
      await linkSalesChannelsToStockLocationWorkflow(container).run({
        input: { id: location.id, add: [web.id] },
      });
      await link.create({
        [Modules.STOCK_LOCATION]: { stock_location_id: location.id },
        [Modules.FULFILLMENT]: { fulfillment_provider_id: FULFILLMENT_PROVIDER },
      });
      created.push(key);
    }
    locationIds.push(location.id);
  }

  // Store: name and currency on first seed only; empty defaults are filled on every run.
  const [store] = await stores.listStores({}, { relations: ["supported_currencies"] });
  if (!store) throw new Error("No Medusa store found; run `medusa db:migrate` first");
  const firstSeed = !store.supported_currencies?.some((c) => c.currency_code === CURRENCY);
  const storeUpdate = {
    ...(firstSeed && {
      name: client.legalName,
      supported_currencies: [
        { currency_code: CURRENCY, is_default: true, is_tax_inclusive: tax.pricesIncludeTax },
      ],
      // Replaces Medusa's "Default Sales Channel" created by the first migration.
      default_sales_channel_id: web.id,
    }),
    ...(!store.default_sales_channel_id && { default_sales_channel_id: web.id }),
    ...(!store.default_region_id && { default_region_id: region.id }),
    ...(!store.default_location_id && { default_location_id: locationIds[0] }),
  };
  if (Object.keys(storeUpdate).length) {
    await updateStoresWorkflow(container).run({
      input: { selector: { id: store.id }, update: storeUpdate },
    });
    created.push("store");
  }

  // Shipping: home delivery (inside / outside Dhaka) from the first location; free pickup per
  // pickup location. Customers pick the option; the fee is editable in the admin.
  let [profile] = await fulfillment.listShippingProfiles({ type: "default" });
  if (!profile) {
    const { result } = await createShippingProfilesWorkflow(container).run({
      input: { data: [{ name: "Default", type: "default" }] },
    });
    profile = result[0]!;
    created.push("shipping_profile:default");
  }

  const storeRules = [
    { attribute: "enabled_in_store", value: "true", operator: "eq" as const },
    { attribute: "is_return", value: "false", operator: "eq" as const },
  ];
  const option = (serviceZoneId: string, name: string, code: string, amount: number) => ({
    name,
    price_type: "flat" as const,
    provider_id: FULFILLMENT_PROVIDER,
    service_zone_id: serviceZoneId,
    shipping_profile_id: profile!.id,
    type: { label: name, description: name, code },
    prices: [
      { currency_code: CURRENCY, amount },
      { region_id: region!.id, amount },
    ],
    rules: storeRules,
  });

  const ensureSet = async (
    name: string,
    type: "shipping" | "pickup",
    locationId: string,
    options: (zoneId: string) => ReturnType<typeof option>[],
  ) => {
    const [existing] = await fulfillment.listFulfillmentSets({ name });
    if (existing) return;
    const set = await fulfillment.createFulfillmentSets({
      name,
      type,
      service_zones: [
        { name: `${name} · Bangladesh`, geo_zones: [{ type: "country", country_code: COUNTRY }] },
      ],
    });
    await link.create({
      [Modules.STOCK_LOCATION]: { stock_location_id: locationId },
      [Modules.FULFILLMENT]: { fulfillment_set_id: set.id },
    });
    await createShippingOptionsWorkflow(container).run({
      input: options(set.service_zones[0]!.id),
    });
    created.push(`fulfillment_set:${name}`);
  };

  await ensureSet(DELIVERY_SET, "shipping", locationIds[0]!, (zone) => [
    option(zone, "Delivery inside Dhaka", "delivery-dhaka", delivery.insideDhaka),
    option(zone, "Delivery outside Dhaka", "delivery-outside-dhaka", delivery.outsideDhaka),
  ]);
  for (const [i, showroom] of showrooms.entries()) {
    if (!showroom.pickup) continue;
    await ensureSet(`${PICKUP_SET_PREFIX}: ${showroom.name}`, "pickup", locationIds[i]!, (zone) => [
      option(zone, `Store pickup: ${showroom.name}`, "store-pickup", 0),
    ]);
  }

  // Publishable API key for the storefront, linked to Web.
  let [key] = await apiKeys.listApiKeys({ type: "publishable", title: PUBLISHABLE_KEY_TITLE });
  if (!key) {
    const { result } = await createApiKeysWorkflow(container).run({
      input: { api_keys: [{ title: PUBLISHABLE_KEY_TITLE, type: "publishable", created_by: "" }] },
    });
    key = result[0]!;
    await linkSalesChannelsToApiKeyWorkflow(container).run({
      input: { id: key.id, add: [web.id] },
    });
    created.push("api_key:publishable");
  }

  return {
    created,
    salesChannelId: web.id,
    regionId: region.id,
    locationIds,
    publishableKey: key.token,
  };
}
