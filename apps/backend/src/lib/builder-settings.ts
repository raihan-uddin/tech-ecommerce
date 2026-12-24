import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import type { BuilderSettings } from "@technova/clients/builder" with {
  "resolution-mode": "import",
};

/** Every variant the setting names, by its path in the setting. */
function namedVariants({ accessories, security }: BuilderSettings): [string, string][] {
  const all: [string, string | null][] = [
    ...Object.entries(accessories).map(([k, v]) => [`accessories.${k}`, v] as [string, typeof v]),
    ...Object.entries(security.doors).flatMap(([door, d]): [string, string | null][] => [
      [`security.doors.${door}.lock`, d.lock],
      [`security.doors.${door}.bracket`, d.bracket],
    ]),
    ...Object.entries(security.accessories).map(
      ([k, v]) => [`security.accessories.${k}`, v] as [string, typeof v],
    ),
  ];
  return all.filter((e): e is [string, string] => !!e[1]);
}

/**
 * Server-side checks on a valid `builder` setting (issues 566, 606): every product the engine
 * adds must be a variant that exists, so a mistyped or deleted product never reaches it, and the
 * bracket for glass doors must be a U-bracket by its `bracket_type` (no value = refused: it is
 * not known to fit). Returns what to tell staff, or null.
 */
export async function builderSettingsProblem(
  container: MedusaContainer,
  value: BuilderSettings,
): Promise<string | null> {
  const wanted = namedVariants(value);
  if (!wanted.length) return null;
  const ids = [...new Set(wanted.map(([, id]) => id))];
  const found = await container
    .resolve(Modules.PRODUCT)
    .listProductVariants({ id: ids }, { select: ["id", "product_id"], take: ids.length });
  const productOf = new Map(found.map((v) => [v.id, v.product_id]));
  const missing = wanted.find(([, id]) => !productOf.has(id));
  if (missing) return `${missing[0]}: this product variant does not exist`;

  const glass = value.security.doors.glass.bracket;
  if (glass) {
    const { data } = await container.resolve(ContainerRegistrationKeys.QUERY).graph({
      entity: "product",
      fields: ["id", "attribute_values.value_text", "attribute_values.attribute.key"],
      filters: { id: productOf.get(glass)! },
    });
    const values = (data[0] as { attribute_values?: AttributeValue[] } | undefined)
      ?.attribute_values;
    if (!values?.some((v) => v?.attribute?.key === "bracket_type" && v.value_text === "u")) {
      return "A glass door needs a U-bracket, and this product's Bracket type is not U.";
    }
  }
  return null;
}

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
