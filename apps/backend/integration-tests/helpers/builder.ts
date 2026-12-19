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
 * The published theme's `package_builder` switch (Theme & Layout), as the admin saves it: the
 * Store API and the storefront both follow it over client.json `features.packageBuilder`.
 */
export async function setPackageBuilderSwitch(container: MedusaContainer, on: boolean) {
  const settings = container.resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE);
  const [row] = await settings.listShopSettings({ key: "theme" });
  const theme = (row?.value ?? {}) as { flags?: Record<string, boolean> };
  const value = { ...theme, flags: { ...theme.flags, package_builder: on } };
  if (row) await settings.updateShopSettings({ id: row.id, value });
  else await settings.createShopSettings({ key: "theme", value });
}
