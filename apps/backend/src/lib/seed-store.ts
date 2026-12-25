import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import {
  createApiKeysWorkflow,
  createRegionsWorkflow,
  createReturnReasonsWorkflow,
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
 * Idempotent, crash-safe and rename-safe: records are found by `metadata.seed_key` (the API key
 * by its link to Web), links and shipping options are checked on every run, and only what is
 * missing is created. Staff edits made in the admin (names, fees, VAT rate) are never overwritten.
 */

export const CURRENCY = "bdt";
export const COUNTRY = "bd";
export const COD_PROVIDER = "pp_system_default";
export const SHOWROOM_PROVIDER = "pp_showroom_default";
export const PAYMENT_PROVIDERS = [COD_PROVIDER, SHOWROOM_PROVIDER];
export const DELIVERY_DHAKA = "delivery-dhaka";
export const DELIVERY_OUTSIDE = "delivery-outside-dhaka";
export const STORE_PICKUP = "store-pickup";
const FULFILLMENT_PROVIDER = "manual_manual";
const DELIVERY_SET_KEY = "delivery";
const PUBLISHABLE_KEY_TITLE = "Web storefront";

/**
 * Return reasons staff and customers pick from (issue 348). Medusa's return reason has one
 * `label`, so the Bangla label is `metadata.label_bn`. "Changed mind" is left out: neither
 * client's policy takes change-of-mind returns (HANDOFF, 18 Dec 2026); staff can add it under
 * Settings → Return reasons.
 */
export const RETURN_REASONS = [
  { value: "dead_on_arrival", label: "Dead on arrival", label_bn: "হাতে পাওয়ার পর থেকেই চলছে না" },
  { value: "wrong_item", label: "Wrong item received", label_bn: "ভুল পণ্য এসেছে" },
  {
    value: "damaged_in_delivery",
    label: "Damaged in delivery",
    label_bn: "ডেলিভারির সময় ভেঙেছে বা নষ্ট হয়েছে",
  },
  { value: "not_as_described", label: "Not as described", label_bn: "বিবরণের সাথে মেলে না" },
];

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

  // Links are checked on every run (not only when the parent is created), so a run that
  // crashed half-way is completed by the next one.
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const linkedIds = async (entity: string, id: string, relation: string) => {
    const { data } = await query.graph({ entity, fields: [`${relation}.id`], filters: { id } });
    const row = data[0] as Record<string, { id: string }[] | undefined> | undefined;
    return (row?.[relation] ?? []).map((r) => r.id);
  };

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
      created.push(key);
    }
    if (!(await linkedIds("stock_location", location.id, "sales_channels")).includes(web.id)) {
      await linkSalesChannelsToStockLocationWorkflow(container).run({
        input: { id: location.id, add: [web.id] },
      });
      created.push(`${key}↔sales_channel:web`);
    }
    const providers = await linkedIds("stock_location", location.id, "fulfillment_providers");
    if (!providers.includes(FULFILLMENT_PROVIDER)) {
      await link.create({
        [Modules.STOCK_LOCATION]: { stock_location_id: location.id },
        [Modules.FULFILLMENT]: { fulfillment_provider_id: FULFILLMENT_PROVIDER },
      });
      created.push(`${key}↔${FULFILLMENT_PROVIDER}`);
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
  // pickup location. Customers pick the option; fees are editable in the admin afterwards.
  let [profile] = await fulfillment.listShippingProfiles({ type: "default" });
  if (!profile) {
    const { result } = await createShippingProfilesWorkflow(container).run({
      input: { data: [{ name: "Default", type: "default" }] },
    });
    profile = result[0]!;
    created.push("shipping_profile:default");
  }

  type OptionSpec = { name: string; code: string; amount: number };
  const allSets = await fulfillment.listFulfillmentSets({}, { relations: ["service_zones"] });

  const ensureSet = async (
    seedKey: string,
    name: string,
    type: "shipping" | "pickup",
    locationId: string,
    specs: OptionSpec[],
  ) => {
    let set = allSets.find(hasKey(seedKey));
    if (!set) {
      // `metadata` is a column on fulfillment_set but missing from CreateFulfillmentSetDTO.
      set = await fulfillment.createFulfillmentSets({
        name,
        type,
        metadata: { seed_key: seedKey },
      } as { name: string; type: string });
      created.push(`fulfillment_set:${seedKey}`);
    }
    let zone = set.service_zones?.[0];
    if (!zone) {
      zone = await fulfillment.createServiceZones({
        fulfillment_set_id: set.id,
        name: `${name} · Bangladesh`,
        geo_zones: [{ type: "country", country_code: COUNTRY }],
      });
      created.push(`service_zone:${seedKey}`);
    }
    if (!(await linkedIds("stock_location", locationId, "fulfillment_sets")).includes(set.id)) {
      await link.create({
        [Modules.STOCK_LOCATION]: { stock_location_id: locationId },
        [Modules.FULFILLMENT]: { fulfillment_set_id: set.id },
      });
      created.push(`fulfillment_set:${seedKey}↔location`);
    }
    const existing = await fulfillment.listShippingOptions(
      { service_zone: { id: zone.id } },
      { relations: ["type"] },
    );
    const missing = specs.filter((s) => !existing.some((o) => o.type?.code === s.code));
    if (missing.length) {
      await createShippingOptionsWorkflow(container).run({
        input: missing.map((s) => ({
          name: s.name,
          price_type: "flat" as const,
          provider_id: FULFILLMENT_PROVIDER,
          service_zone_id: zone!.id,
          shipping_profile_id: profile!.id,
          type: { label: s.name, description: s.name, code: s.code },
          prices: [
            { currency_code: CURRENCY, amount: s.amount },
            { region_id: region!.id, amount: s.amount },
          ],
          rules: [
            { attribute: "enabled_in_store", value: "true", operator: "eq" as const },
            { attribute: "is_return", value: "false", operator: "eq" as const },
          ],
        })),
      });
      created.push(...missing.map((s) => `shipping_option:${s.code}`));
    }
  };

  await ensureSet(DELIVERY_SET_KEY, "Home delivery", "shipping", locationIds[0]!, [
    { name: "Delivery inside Dhaka", code: DELIVERY_DHAKA, amount: delivery.insideDhaka },
    { name: "Delivery outside Dhaka", code: DELIVERY_OUTSIDE, amount: delivery.outsideDhaka },
  ]);
  for (const [i, showroom] of showrooms.entries()) {
    if (!showroom.pickup) continue;
    await ensureSet(
      `pickup:${locationKey(showroom.name)}`,
      `Store pickup: ${showroom.name}`,
      "pickup",
      locationIds[i]!,
      [{ name: `Store pickup: ${showroom.name}`, code: STORE_PICKUP, amount: 0 }],
    );
  }

  // Return reasons: a reason staff renamed or deleted is not created again.
  const orders = container.resolve(Modules.ORDER);
  const reasons = await orders.listReturnReasons({}, { withDeleted: true });
  const missingReasons = RETURN_REASONS.filter(
    (r) => !reasons.some((x) => x.value === r.value || hasKey(`return_reason:${r.value}`)(x)),
  );
  if (missingReasons.length) {
    await createReturnReasonsWorkflow(container).run({
      input: {
        data: missingReasons.map(({ value, label, label_bn }) => ({
          value,
          label,
          metadata: { seed_key: `return_reason:${value}`, label_bn },
        })),
      },
    });
    created.push(...missingReasons.map((r) => `return_reason:${r.value}`));
  }

  // Publishable API key for the storefront: whichever active key is linked to Web (so a
  // renamed key is still found), else a new one.
  const keys = (await apiKeys.listApiKeys({ type: "publishable" })).filter((k) => !k.revoked_at);
  let key: (typeof keys)[number] | undefined;
  for (const k of keys) {
    if ((await linkedIds("api_key", k.id, "sales_channels")).includes(web.id)) key = k;
  }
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
