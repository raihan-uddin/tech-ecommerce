import type { MedusaContainer } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { BRAND_MODULE } from "../modules/brand";

/**
 * How many products, categories and brands carry their own SEO title or description (issue 514):
 * on those pages the own text wins over the SEO Center templates, so the admin shows the count
 * next to the templates. Products and categories keep them in `metadata`, brands in `content`.
 */
export const OVERRIDE_KEYS = [
  "seo_title",
  "seo_description",
  "seo_title_bn",
  "seo_description_bn",
] as const;

export function hasSeoOverride(fields: Record<string, unknown> | null | undefined): boolean {
  return OVERRIDE_KEYS.some((k) => typeof fields?.[k] === "string" && fields[k].trim() !== "");
}

export async function countSeoOverrides(container: MedusaContainer) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const [{ data: products }, { data: categories }] = await Promise.all([
    query.graph({ entity: "product", fields: ["metadata"] }),
    query.graph({ entity: "product_category", fields: ["metadata"] }),
  ]);
  const brands = await container
    .resolve<{ listBrands(f: object, c: object): Promise<{ content?: unknown }[]> }>(BRAND_MODULE)
    .listBrands({}, { select: ["content"] });
  const count = (rows: unknown[], read: (r: never) => unknown) =>
    rows.filter((r) => hasSeoOverride(read(r as never) as Record<string, unknown>)).length;
  return {
    products: count(products, (p: { metadata?: unknown }) => p.metadata),
    categories: count(categories, (c: { metadata?: unknown }) => c.metadata),
    brands: count(brands, (b: { content?: unknown }) => b.content),
  };
}
