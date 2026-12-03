import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import productBrandLink from "../../../links/product-brand";
import { BRAND_MODULE } from "../../../modules/brand";
import type BrandModuleService from "../../../modules/brand/service";
import { BRAND_FIELDS, createBrandWorkflow } from "../../../workflows/brand/brand-admin";
import { toHandle, type CreateBrandBody } from "./validators";

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /admin/brands?q&limit&offset (`catalogue.view`, #299): active and inactive brands in
 * display order (rank, then name). `q` matches the name or handle. Each brand carries
 * `product_count`, so staff see which brands are in use before deleting one.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = ListQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, parsed.error.issues[0]!.message);
  }
  const { q, limit, offset } = parsed.data;
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const [brands, count] = await req.scope
    .resolve<BrandModuleService>(BRAND_MODULE)
    .listAndCountBrands(
      like ? { $or: [{ name: { $ilike: like } }, { handle: { $ilike: like } }] } : {},
      {
        select: [...BRAND_FIELDS],
        order: { rank: "ASC", name: "ASC" },
        take: limit,
        skip: offset,
      },
    );
  const { data: links } = brands.length
    ? await req.scope.resolve(ContainerRegistrationKeys.QUERY).graph({
        entity: productBrandLink.entryPoint,
        fields: ["brand_id"],
        filters: { brand_id: brands.map((b) => b.id) },
      })
    : { data: [] };
  const used = new Map<string, number>();
  for (const l of links) used.set(l.brand_id, (used.get(l.brand_id) ?? 0) + 1);
  res.json({
    brands: brands.map((b) => ({ ...b, product_count: used.get(b.id) ?? 0 })),
    count,
    limit,
    offset,
  });
}

/** POST /admin/brands (`catalogue.edit`): handle defaults to a slug of the name. Audited. */
export async function POST(
  req: MedusaRequest<z.infer<typeof CreateBrandBody>>,
  res: MedusaResponse,
) {
  const body = req.validatedBody;
  const handle = body.handle ?? toHandle(body.name);
  if (!handle) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "Give the brand a handle (URL slug)");
  }
  const { result } = await createBrandWorkflow(req.scope).run({
    input: { data: { ...body, handle }, actor: auditActor(req) },
  });
  res.status(201).json({ brand: result });
}
