import type { MedusaContainer } from "@medusajs/framework/types";
import { Modules } from "@medusajs/framework/utils";

/**
 * Server-side check on the `builder` setting beyond its shape (issue 566): every accessory the
 * engine adds must be a variant that exists, so a mistyped or deleted product never reaches the
 * engine. Returns what to tell staff, or null.
 */
export async function builderVariantProblem(
  container: MedusaContainer,
  accessories: Record<string, string | null>,
): Promise<string | null> {
  const wanted = Object.entries(accessories).filter((e): e is [string, string] => !!e[1]);
  if (!wanted.length) return null;
  const found = await container
    .resolve(Modules.PRODUCT)
    .listProductVariants(
      { id: wanted.map(([, id]) => id) },
      { select: ["id"], take: wanted.length },
    );
  const ids = new Set(found.map((v) => v.id));
  const missing = wanted.find(([, id]) => !ids.has(id));
  return missing ? `accessories.${missing[0]}: this product variant does not exist` : null;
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
