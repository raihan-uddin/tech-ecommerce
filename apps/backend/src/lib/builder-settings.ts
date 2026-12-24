import { isDeepStrictEqual } from "node:util";
import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import type { BuilderSettings } from "@technova/clients/builder" with {
  "resolution-mode": "import",
};
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";

type Security = BuilderSettings["security"];

/** The door part of the saved `builder` setting (none before issue 606). */
export async function savedSecurity(container: MedusaContainer): Promise<Security | undefined> {
  const saved = await container
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<Partial<BuilderSettings>>("builder");
  return saved?.security;
}

/** Every variant the setting names, by its path in the setting. */
function namedVariants(
  { accessories, security }: BuilderSettings,
  doors: boolean,
): [string, string][] {
  const all: [string, string | null][] = [
    ...Object.entries(accessories).map(([k, v]) => [`accessories.${k}`, v] as [string, typeof v]),
  ];
  if (doors) {
    for (const [door, d] of Object.entries(security.doors)) {
      all.push([`security.doors.${door}.lock`, d.lock]);
      all.push([`security.doors.${door}.bracket`, d.bracket]);
    }
    for (const [k, v] of Object.entries(security.accessories)) {
      all.push([`security.accessories.${k}`, v]);
    }
  }
  return all.filter((e): e is [string, string] => !!e[1]);
}

/**
 * Server-side checks on a valid `builder` setting (issues 566, 606): every product the engine
 * adds must be a variant that exists, so a mistyped or deleted product never reaches it, and the
 * door products must be what they are chosen for by their `door_part`, the bracket for glass doors
 * a U-bracket by its `bracket_type` (no value = refused: it is not known to fit).
 * Door products that are the ones already saved (`saved`) are not checked: one that was deleted or
 * lost its value later must not stop a CCTV change, and the rules check each of them again on
 * every package. Returns what to tell staff, or null.
 */
export async function builderSettingsProblem(
  container: MedusaContainer,
  value: BuilderSettings,
  saved?: Security,
): Promise<string | null> {
  const doors = !isDeepStrictEqual(value.security, saved);
  const wanted = namedVariants(value, doors);
  if (!wanted.length) return null;
  const ids = [...new Set(wanted.map(([, id]) => id))];
  const found = await container
    .resolve(Modules.PRODUCT)
    .listProductVariants({ id: ids }, { select: ["id", "product_id"], take: ids.length });
  const productOf = new Map(found.map((v) => [v.id, v.product_id]));
  const missing = wanted.find(([, id]) => !productOf.has(id));
  if (missing) return `${missing[0]}: this product variant does not exist`;

  // What each door product is: only known parts reach the rules (they check it again).
  const parts = doors ? namedDoorParts(value) : [];
  if (!parts.length) return null;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "title", "attribute_values.value_text", "attribute_values.attribute.key"],
    filters: { id: [...new Set(parts.map(([id]) => productOf.get(id)!))] },
  });
  const products = new Map((data as DoorProduct[]).map((p) => [p.id, p]));
  const valueOf = (variant: string, key: string) =>
    products.get(productOf.get(variant)!)?.attribute_values?.find((v) => v?.attribute?.key === key)
      ?.value_text;
  for (const [variant, part] of parts) {
    if (valueOf(variant, "door_part") !== part) {
      const title = products.get(productOf.get(variant)!)?.title ?? variant;
      return `${title} is not marked as "${DOOR_PART_NAMES[part]}". Set its "Part of a door" value first, or choose another product.`;
    }
  }
  const glass = value.security.doors.glass.bracket;
  if (glass && valueOf(glass, "bracket_type") !== "u") {
    return "A glass door needs a U-bracket, and this product's Bracket type is not set to U.";
  }
  return null;
}

type DoorPart = "exit_button" | "lock" | "bracket" | "power_supply" | "backup_battery";
/** The option labels of the `door_part` attribute (a test compares them). */
export const DOOR_PART_NAMES: Record<DoorPart, string> = {
  exit_button: "Exit button",
  lock: "Lock",
  bracket: "Lock bracket",
  power_supply: "Power supply",
  backup_battery: "Backup battery",
};

/** The door products the setting names, with the part each must be. */
function namedDoorParts({ security }: BuilderSettings): [string, DoorPart][] {
  const all: [string | null, DoorPart][] = [
    ...Object.values(security.doors).flatMap((d): [string | null, DoorPart][] => [
      [d.lock, "lock"],
      [d.bracket, "bracket"],
    ]),
    [security.accessories.exit_button, "exit_button"],
    [security.accessories.power_supply, "power_supply"],
    [security.accessories.backup_battery, "backup_battery"],
  ];
  return all.filter((e): e is [string, DoorPart] => !!e[0]);
}

type DoorProduct = { id: string; title: string; attribute_values?: AttributeValue[] };
type AttributeValue = { value_text?: string | null; attribute?: { key?: string } | null } | null;

export type VariantChoice = {
  id: string;
  title: string;
  product_title: string;
  sku: string | null;
};

/** Variants for the accessory pickers: by id (to show the saved ones) or a search by name/SKU. */
export async function builderVariantChoices(
  container: MedusaContainer,
  query: { ids?: string[]; q?: string },
): Promise<VariantChoice[]> {
  const product = container.resolve(Modules.PRODUCT);
  const pick = (v: {
    id: string;
    title?: string | null;
    sku?: string | null;
    product?: { title?: string | null } | null;
  }): VariantChoice => ({
    id: v.id,
    title: v.title ?? "",
    product_title: v.product?.title ?? "",
    sku: v.sku ?? null,
  });
  if (query.ids?.length) {
    const rows = await product.listProductVariants(
      { id: query.ids },
      { select: ["id", "title", "sku", "product.title"], relations: ["product"], take: 20 },
    );
    return rows.map(pick);
  }
  const q = query.q?.trim();
  if (!q) return [];
  const products = await product.listProducts(
    { q },
    { select: ["id", "title"], relations: ["variants"], take: 10 },
  );
  return products
    .flatMap((p) => (p.variants ?? []).map((v) => pick({ ...v, product: { title: p.title } })))
    .slice(0, 30);
}
