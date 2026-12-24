import { readFileSync } from "node:fs";
import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { AuditActor } from "../lib/audit/record";
import { revalidateAfterImport } from "../lib/import-revalidate";
import { type ContentKind, validateContent } from "../lib/page-content";
import { BRAND_MODULE } from "../modules/brand";
import type BrandModuleService from "../modules/brand/service";
import { updateBrandContentWorkflow } from "../workflows/brand/brand-content";
import {
  updateCategoryPageContentWorkflow,
  updateProductPageContentWorkflow,
} from "../workflows/content/update-page-content";

/**
 * `medusa exec ./src/scripts/import-page-content.js file=<path> [dry-run]`: writes the page
 * text staff would type into the admin cards in bulk, through the same validation and workflows
 * as those cards (so the storefront reads it the same way and each change is audited, actor
 * "system" / `import-page-content`). File:
 *
 *   { "products":   [{ "external_id": "123", "content": { pros, cons, best_for, in_box, summary_bn },
 *                      "seo": { seo_title, seo_description, seo_title_bn, seo_description_bn } }],
 *     "categories": [{ "handle": "ip-camera", "content": { name_bn, description, description_bn,
 *                      bottom_heading, bottom_text, faqs, seo_title, ... } }],
 *     "brands":     [{ "handle": "dahua", "content": { description: {en, bn}, bottom_heading,
 *                      bottom_text, faqs, seo_title, seo_description, ... } }] }
 *
 * Only the keys given change (the admin cards' patch rule). A key in the file overwrites what
 * staff typed for it, the product text keys of issue 303 included (`title_bn`, `description_bn`,
 * `warranty_text`, `warranty_text_bn`, `content_status`): leave a key out to keep the staff
 * value. A row that fails validation is skipped and listed; the rest go on. Products are matched by `external_id` (the ERP id),
 * categories and brands by handle.
 */
type Row = { content?: Record<string, unknown>; seo?: Record<string, unknown> };
type File = {
  products?: (Row & { external_id: string })[];
  categories?: { handle: string; content: Record<string, unknown> }[];
  brands?: { handle: string; content: Record<string, unknown> }[];
};

const ACTOR: AuditActor = {
  user_id: null,
  role: "system",
  ip: null,
  user_agent: "import-page-content",
};

export default async function importPageContent({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const dryRun = args.includes("dry-run");
  const file = args.find((a) => a.startsWith("file="))?.slice(5);
  if (!file)
    throw new Error(
      "Pass file=<path to the content JSON>. A key in the file overwrites what staff typed for it (warranty terms too); leave a key out to keep the staff value.",
    );
  const data = JSON.parse(readFileSync(file, "utf8")) as File;

  const counts = { products: 0, categories: 0, brands: 0, skipped: 0, missing: 0 };
  const problems: string[] = [];
  const check = (kind: ContentKind, value: unknown, where: string) => {
    const r = validateContent(kind, value);
    if (!r.ok) problems.push(`${where} ${kind}: ${r.error}`);
    return r.ok ? r.value : null;
  };

  const rows = data.products ?? [];
  const { data: products } = await query.graph({
    entity: "product",
    fields: ["id", "external_id", "handle"],
    filters: { external_id: rows.map((r) => String(r.external_id)) },
  });
  const idOf = new Map(products.map((p) => [String(p.external_id), p.id as string]));
  const handleOf = new Map(products.map((p) => [p.id as string, p.handle as string]));
  // Pages whose text changed, for the storefront cache drop at the end.
  const productHandles: string[] = [];
  const categoryHandles: string[] = [];

  for (const row of rows) {
    const id = idOf.get(String(row.external_id));
    if (!id) {
      counts.missing++;
      problems.push(`product ${row.external_id}: not in the store`);
      continue;
    }
    const parts: [
      ContentKind,
      "product.content.update" | "product.seo.update",
      Record<string, unknown> | undefined,
    ][] = [
      ["product_content", "product.content.update", row.content],
      ["product_seo", "product.seo.update", row.seo],
    ];
    let wrote = false;
    for (const [kind, action, value] of parts) {
      if (!value || Object.keys(value).length === 0) continue;
      const changes = check(kind, value, `product ${row.external_id}`);
      if (!changes) {
        counts.skipped++;
        continue;
      }
      if (!dryRun) {
        await updateProductPageContentWorkflow(container).run({
          input: { product_id: id, action, changes, actor: ACTOR },
        });
      }
      wrote = true;
    }
    if (wrote) {
      counts.products++;
      const handle = handleOf.get(id);
      if (handle) productHandles.push(handle);
    }
  }

  const cats = data.categories ?? [];
  const { data: categories } = await query.graph({
    entity: "product_category",
    fields: ["id", "handle"],
    filters: { handle: cats.map((c) => c.handle) },
  });
  const catId = new Map(categories.map((c) => [c.handle as string, c.id as string]));
  for (const row of cats) {
    const id = catId.get(row.handle);
    if (!id) {
      counts.missing++;
      problems.push(`category ${row.handle}: not in the store`);
      continue;
    }
    const changes = check("category_content", row.content, `category ${row.handle}`);
    if (!changes) {
      counts.skipped++;
      continue;
    }
    if (!dryRun) {
      await updateCategoryPageContentWorkflow(container).run({
        input: { category_id: id, changes, actor: ACTOR },
      });
    }
    counts.categories++;
    categoryHandles.push(row.handle);
  }

  const brandRows = data.brands ?? [];
  const brandList = brandRows.length
    ? await container
        .resolve<BrandModuleService>(BRAND_MODULE)
        .listBrands({ handle: brandRows.map((b) => b.handle) }, { select: ["id", "handle"] })
    : [];
  const brandId = new Map(brandList.map((b) => [b.handle, b.id]));
  for (const row of brandRows) {
    const id = brandId.get(row.handle);
    if (!id) {
      counts.missing++;
      problems.push(`brand ${row.handle}: not in the store`);
      continue;
    }
    const changes = check("brand_content", row.content, `brand ${row.handle}`);
    if (!changes) {
      counts.skipped++;
      continue;
    }
    if (!dryRun) {
      await updateBrandContentWorkflow(container).run({
        input: { brand_id: id, changes, actor: ACTOR },
      });
    }
    counts.brands++;
  }

  logger.info(
    `${dryRun ? "[dry run] " : ""}page content: ${counts.products} products, ` +
      `${counts.categories} categories, ${counts.brands} brands written; ` +
      `${counts.skipped} parts refused, ` +
      `${counts.missing} not in the store`,
  );
  for (const p of problems.slice(0, 50)) logger.info(`  ${p}`);
  if (problems.length > 50) logger.info(`  … and ${problems.length - 50} more`);

  // The workflows do not tell the storefront (the admin routes do): drop its cache once here,
  // so brand, category and product pages show the new text now (issue 1098).
  const written = counts.products + counts.categories + counts.brands;
  if (!dryRun && written > 0) {
    const ok = await revalidateAfterImport({ productHandles, categoryHandles }, logger);
    logger.info(`storefront cache refresh: ${ok} call(s) accepted (a failure is warned above)`);
  }
}
