import type { MedusaContainer } from "@medusajs/framework/types";
import { ProductStatus } from "@medusajs/framework/utils";
import { createProductsWorkflow } from "@medusajs/medusa/core-flows";
import { builderSettings, resetBuilderCache } from "../../src/lib/builder";
import { ATTRIBUTE_MODULE } from "../../src/modules/attribute";
import type AttributeModuleService from "../../src/modules/attribute/service";
import { SHOP_SETTINGS_MODULE } from "../../src/modules/shop-settings";
import type ShopSettingsModuleService from "../../src/modules/shop-settings/service";

/**
 * A small builder catalogue (#551): an analog camera in stock and one out of stock, a 4-channel
 * XVR, a 1 TB disk, a balun (an accessory in the settings) and a draft camera. Returns the
 * variant id of each.
 */
export async function seedBuilderCatalogue(container: MedusaContainer, salesChannelId?: string) {
  resetBuilderCache();
  const variant: Record<string, string> = {};
  const product = (title: string, amount: number, tracked = false) => ({
    title,
    status: ProductStatus.PUBLISHED,
    // In the shop's sales channel when a cart must be able to take it.
    ...(salesChannelId ? { sales_channels: [{ id: salesChannelId }] } : {}),
    options: [{ title: "Default", values: ["Default"] }],
    variants: [
      {
        title: "Default",
        sku: title.replace(/\W+/g, "-").toUpperCase(),
        options: { Default: "Default" },
        // Tracked with no stock = out of stock; untracked = always sellable.
        manage_inventory: tracked,
        prices: [{ currency_code: "bdt", amount }],
      },
    ],
  });
  const { result } = await createProductsWorkflow(container).run({
    input: {
      products: [
        product("HDCVI Dome 2MP", 1450),
        product("HDCVI Dome 2MP cheap", 1300, true), // out of stock
        product("XVR 4-Channel", 3300),
        product("SkyHawk 1TB", 3500),
        product("Video Balun", 150),
        product("Draft Camera", 900),
      ],
    },
  });
  const [cam, cheap, xvr, disk, balun, draft] = result;
  for (const [k, p] of Object.entries({ cam, cheap, xvr, disk, balun, draft })) {
    variant[k] = p!.variants![0]!.id;
  }
  await container.resolve("product").updateProducts(draft!.id, { status: ProductStatus.DRAFT });

  const attrs = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const enumOf = (values: string[]) =>
    values.map((value) => ({ value, label: { en: value, bn: value } })) as unknown as Record<
      string,
      unknown
    >;
  const created = await attrs.createAttributes([
    {
      key: "signal",
      label: { en: "Signal", bn: "" },
      type: "enum",
      options: enumOf(["hd_analog", "ip", "hybrid"]),
    },
    { key: "resolution_mp", label: { en: "Resolution", bn: "" }, type: "number" },
    {
      key: "indoor_outdoor",
      label: { en: "Indoor / outdoor", bn: "" },
      type: "enum",
      options: enumOf(["indoor", "outdoor", "both"]),
    },
    { key: "channels", label: { en: "Channels", bn: "" }, type: "number" },
    { key: "hdd_bays", label: { en: "HDD bays", bn: "" }, type: "number" },
    { key: "max_hdd_tb", label: { en: "Max HDD", bn: "" }, type: "number" },
    { key: "storage_tb", label: { en: "Storage", bn: "" }, type: "number" },
  ]);
  const id = Object.fromEntries(created.map((a) => [a.key, a.id]));
  const text = (product_id: string, key: string, value_text: string) => ({
    product_id,
    attribute_id: id[key]!,
    value_text,
  });
  const number = (product_id: string, key: string, value_number: number) => ({
    product_id,
    attribute_id: id[key]!,
    value_number,
  });
  const camera = (p: { id: string }) => [
    text(p.id, "signal", "hd_analog"),
    number(p.id, "resolution_mp", 2),
    text(p.id, "indoor_outdoor", "indoor"),
  ];
  await attrs.createProductAttributeValues([
    ...camera(cam!),
    ...camera(cheap!),
    ...camera(draft!),
    text(xvr!.id, "signal", "hd_analog"),
    number(xvr!.id, "channels", 4),
    number(xvr!.id, "hdd_bays", 1),
    number(xvr!.id, "max_hdd_tb", 6),
    number(disk!.id, "storage_tb", 1),
  ] as never);
  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  const value = {
    ...(await builderSettings(container)),
    accessories: {
      balun: variant.balun!,
      power_adapter_12v: null,
      cat6_per_m: null,
      coax_per_m: null,
      conduit_per_m: null,
      rack: null,
      monitor: null,
    },
  };
  const [row] = await settings.listShopSettings({ key: "builder" });
  if (row) await settings.updateShopSettings({ id: row.id, value });
  else await settings.createShopSettings({ key: "builder", value });
  return variant;
}

/**
 * Door products for the Security builder (issue 606), chosen in the settings for a wooden door: a
 * terminal that drives a lock, an out-of-stock lock, a bracket, an exit button and a power supply.
 * `gate` is an in-stock lock, chosen for a metal door. Run after `seedBuilderCatalogue`.
 */
export async function seedDoorProducts(container: MedusaContainer, salesChannelId: string) {
  resetBuilderCache();
  const seeds = {
    terminal: ["Face Terminal", 9000, null],
    lock: ["Magnetic Lock 600", 2500, "lock"],
    gate: ["Magnetic Lock 1200", 4000, "lock"],
    bracket: ["Lock Bracket", 400, "bracket"],
    button: ["Exit Button", 300, "exit_button"],
    power: ["Door Power Supply", 900, "power_supply"],
  } as const;
  const { result } = await createProductsWorkflow(container).run({
    input: {
      products: Object.entries(seeds).map(([key, [title, amount]]) => ({
        title,
        status: ProductStatus.PUBLISHED,
        sales_channels: [{ id: salesChannelId }],
        options: [{ title: "Default", values: ["Default"] }],
        variants: [
          {
            title: "Default",
            sku: title.replace(/\W+/g, "-").toUpperCase(),
            options: { Default: "Default" },
            manage_inventory: key === "lock", // tracked with no stock = out of stock
            prices: [{ currency_code: "bdt", amount }],
          },
        ],
      })),
    },
  });
  const keys = Object.keys(seeds) as (keyof typeof seeds)[];
  const product = (key: keyof typeof seeds) => result[keys.indexOf(key)]!;
  const variant = Object.fromEntries(keys.map((k) => [k, product(k).variants![0]!.id])) as Record<
    keyof typeof seeds,
    string
  >;

  const attrs = container.resolve<AttributeModuleService>(ATTRIBUTE_MODULE);
  const label = (en: string) => ({ en, bn: "" });
  const [part, mode, functions, relay] = await attrs.createAttributes([
    { key: "door_part", label: label("Part of a door"), type: "enum" },
    { key: "lock_fail_mode", label: label("Door in a power cut"), type: "enum" },
    { key: "terminal_functions", label: label("Terminal functions"), type: "enum_multi" },
    { key: "door_relay", label: label("Door relay"), type: "boolean" },
  ]);
  const at = (key: keyof typeof seeds) => ({ product_id: product(key).id });
  await attrs.createProductAttributeValues([
    ...keys.flatMap((k) =>
      seeds[k][2] ? [{ ...at(k), attribute_id: part!.id, value_text: seeds[k][2] }] : [],
    ),
    { ...at("lock"), attribute_id: mode!.id, value_text: "fail_safe" },
    { ...at("gate"), attribute_id: mode!.id, value_text: "fail_safe" },
    { ...at("terminal"), attribute_id: functions!.id, value_list: ["access", "attendance"] },
    { ...at("terminal"), attribute_id: relay!.id, value_bool: true },
  ] as never);

  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  const [row] = await settings.listShopSettings({ key: "builder" });
  const value = await builderSettings(container);
  await settings.updateShopSettings({
    id: row!.id,
    value: {
      ...value,
      security: {
        ...value.security,
        doors: {
          ...value.security.doors,
          wooden: { lock: variant.lock, bracket: variant.bracket },
          metal: { lock: variant.gate, bracket: variant.bracket },
        },
        accessories: {
          exit_button: variant.button,
          power_supply: variant.power,
          backup_battery: null,
        },
      },
    },
  });
  return variant;
}

/**
 * The published theme's `package_builder` switch (Theme & Layout), as the admin saves it: the
 * Store API and the storefront both follow it over client.json `features.packageBuilder`.
 * `security_builder` is the Security builder's own switch (issue 606).
 */
export async function setPackageBuilderSwitch(
  container: MedusaContainer,
  on: boolean,
  flag: "package_builder" | "security_builder" = "package_builder",
) {
  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  const [row] = await settings.listShopSettings({ key: "theme" });
  const theme = (row?.value ?? {}) as { flags?: Record<string, boolean> };
  const value = { ...theme, flags: { ...theme.flags, [flag]: on } };
  if (row) await settings.updateShopSettings({ id: row.id, value });
  else await settings.createShopSettings({ key: "theme", value });
}
