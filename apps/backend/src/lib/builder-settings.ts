import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import type { BuilderSettings } from "@technova/clients/builder" with {
  "resolution-mode": "import",
};
import { validateSetting } from "./settings/schemas";
import { SHOP_SETTINGS_MODULE } from "../modules/shop-settings";
import type ShopSettingsModuleService from "../modules/shop-settings/service";

type Saved = Partial<BuilderSettings> | null;

/** The `builder` setting as it is stored (one from before issue 606 has no `security`). */
export function savedBuilderSettings(container: MedusaContainer): Promise<Saved> {
  return container
    .resolve<ShopSettingsModuleService>(SHOP_SETTINGS_MODULE)
    .getSetting<Partial<BuilderSettings>>("builder");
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

/** A product the setting names: where, which variant, and what it must be on a door. */
type Named = { path: string; id: string; part?: DoorPart };

function namedVariants(value: Saved): Named[] {
  const { accessories, security } = value ?? {};
  const all: (Omit<Named, "id"> & { id: string | null })[] = [
    ...Object.entries(accessories ?? {}).map(([k, id]) => ({ path: `accessories.${k}`, id })),
    ...Object.entries(security?.doors ?? {}).flatMap(([door, d]) => [
      { path: `security.doors.${door}.lock`, id: d.lock, part: "lock" as const },
      { path: `security.doors.${door}.bracket`, id: d.bracket, part: "bracket" as const },
    ]),
    ...Object.entries(security?.accessories ?? {}).map(([k, id]) => ({
      path: `security.accessories.${k}`,
      id,
      part: k as DoorPart,
    })),
  ];
  return all.filter((n): n is Named => !!n.id);
}

/**
 * Server-side checks on a valid `builder` setting (issues 566, 606): every product the engine
 * adds must be a variant that exists, so a mistyped or deleted product never reaches it, and the
 * door products must be what they are chosen for by their `door_part`, the bracket for glass doors
 * a U-bracket by its `bracket_type` (no value = refused: it is not known to fit).
 * A product that is already saved in the same place (`saved`) is not checked: one that was deleted
 * or lost its value later must not stop another change, and the rules check each of them again on
 * every package. Returns what to tell staff, or null.
 */
export async function builderSettingsProblem(
  container: MedusaContainer,
  value: BuilderSettings,
  saved: Saved = null,
): Promise<string | null> {
  const before = new Map(namedVariants(saved).map((n) => [n.path, n.id]));
  const wanted = namedVariants(value).filter((n) => before.get(n.path) !== n.id);
  if (!wanted.length) return null;
  const ids = [...new Set(wanted.map((n) => n.id))];
  const found = await container
    .resolve(Modules.PRODUCT)
    .listProductVariants({ id: ids }, { select: ["id", "product_id"], take: ids.length });
  const productOf = new Map(found.map((v) => [v.id, v.product_id]));
  const missing = wanted.find((n) => !productOf.has(n.id));
  if (missing) return `${missing.path}: this product variant does not exist`;

  // What each door product is: only known parts reach the rules (they check it again).
  const parts = wanted.filter((n) => n.part);
  if (!parts.length) return null;
  const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: "product",
    fields: ["id", "title", "attribute_values.value_text", "attribute_values.attribute.key"],
    filters: { id: [...new Set(parts.map((n) => productOf.get(n.id)!))] },
  });
  const products = new Map((data as DoorProduct[]).map((p) => [p.id, p]));
  const valueOf = (variant: string, key: string) =>
    products.get(productOf.get(variant)!)?.attribute_values?.find((v) => v?.attribute?.key === key)
      ?.value_text;
  for (const { id, part } of parts) {
    if (valueOf(id, "door_part") !== part) {
      const title = products.get(productOf.get(id)!)?.title ?? id;
      return `${title} is not marked as "${DOOR_PART_NAMES[part!]}". Set its "Part of a door" value first, or choose another product.`;
    }
  }
  const glass = parts.find((n) => n.path === "security.doors.glass.bracket");
  if (glass && valueOf(glass.id, "bracket_type") !== "u") {
    return "A glass door needs a U-bracket, and this product's Bracket type is not set to U.";
  }
  return null;
}

type DoorProduct = { id: string; title: string; attribute_values?: AttributeValue[] };
type AttributeValue = { value_text?: string | null; attribute?: { key?: string } | null } | null;

/**
 * The rules on a staff member's screen for a "Test a build" (nothing is saved), checked like a
 * save. No settings sent: `draft` is undefined and the saved rules apply.
 */
export async function draftBuilderSettings(
  container: MedusaContainer,
  settings: unknown,
): Promise<{ draft?: BuilderSettings; problem?: string }> {
  if (settings === undefined) return {};
  const check = validateSetting("builder", settings);
  if (!check.ok) return { problem: check.error };
  const draft = check.value as unknown as BuilderSettings;
  const problem = await builderSettingsProblem(
    container,
    draft,
    await savedBuilderSettings(container),
  );
  return problem ? { problem } : { draft };
}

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
      {
        select: ["id", "title", "sku", "product.title"],
        relations: ["product"],
        take: query.ids.length,
      },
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
