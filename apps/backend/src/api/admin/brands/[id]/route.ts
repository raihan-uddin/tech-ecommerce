import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { writeBrand } from "../../../../lib/brand-stale-write";
import productBrandLink from "../../../../links/product-brand";
import { BRAND_MODULE } from "../../../../modules/brand";
import type BrandModuleService from "../../../../modules/brand/service";
import {
  BRAND_FIELDS,
  deleteBrandWorkflow,
  updateBrandWorkflow,
} from "../../../../workflows/brand/brand-admin";
import type { UpdateBrandBody } from "../validators";

/**
 * GET /admin/brands/:id (`catalogue.view`). Also `product_count`, as in the list, and `updated_at`,
 * which a save sends back as `expected_updated_at` (issue 394).
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const brand = await req.scope
    .resolve<BrandModuleService>(BRAND_MODULE)
    .retrieveBrand(req.params.id!, { select: [...BRAND_FIELDS, "updated_at"] });
  const { data: links } = await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
    entity: productBrandLink.entryPoint,
    fields: ["product_id"],
    filters: { brand_id: brand.id },
  });
  res.json({ brand: { ...brand, product_count: links.length } });
}

/**
 * POST /admin/brands/:id (`catalogue.edit`): partial update. Audited. With `expected_updated_at`,
 * 409 `brand_changed` when somebody changed the brand since; the answer has the next one.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateBrandBody>>,
  res: MedusaResponse,
) {
  const { expected_updated_at, ...data } = req.validatedBody;
  const saved = await writeBrand(req, res, expected_updated_at, () =>
    updateBrandWorkflow(req.scope).run({
      input: { id: req.params.id!, data, actor: auditActor(req) },
    }),
  );
  if (saved) res.json({ brand: saved.result });
}

/** DELETE /admin/brands/:id (`catalogue.edit`): refused (400) while products use it. Audited. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  await deleteBrandWorkflow(req.scope).run({
    input: { id: req.params.id!, actor: auditActor(req) },
  });
  res.json({ id: req.params.id, object: "brand", deleted: true });
}
