import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { BRAND_MODULE } from "../../../../modules/brand";
import type BrandModuleService from "../../../../modules/brand/service";
import {
  BRAND_FIELDS,
  deleteBrandWorkflow,
  updateBrandWorkflow,
} from "../../../../workflows/brand/brand-admin";
import type { UpdateBrandBody } from "../validators";

/** GET /admin/brands/:id (`catalogue.view`). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const brand = await req.scope
    .resolve<BrandModuleService>(BRAND_MODULE)
    .retrieveBrand(req.params.id!, { select: [...BRAND_FIELDS] });
  res.json({ brand });
}

/** POST /admin/brands/:id (`catalogue.edit`): partial update. Audited. */
export async function POST(
  req: MedusaRequest<z.infer<typeof UpdateBrandBody>>,
  res: MedusaResponse,
) {
  const { result } = await updateBrandWorkflow(req.scope).run({
    input: { id: req.params.id!, data: req.validatedBody, actor: auditActor(req) },
  });
  res.json({ brand: result });
}

/** DELETE /admin/brands/:id (`catalogue.edit`): refused (400) while products use it. Audited. */
export async function DELETE(req: MedusaRequest, res: MedusaResponse) {
  await deleteBrandWorkflow(req.scope).run({
    input: { id: req.params.id!, actor: auditActor(req) },
  });
  res.json({ id: req.params.id, object: "brand", deleted: true });
}
