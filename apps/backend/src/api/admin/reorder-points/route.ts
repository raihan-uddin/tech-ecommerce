import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { pointOf } from "../../../lib/reorder-points";
import { REORDER_POINT_MODULE } from "../../../modules/reorder-point";
import type ReorderPointModuleService from "../../../modules/reorder-point/service";
import {
  setReorderPointWorkflow,
  withReorderPointLock,
} from "../../../workflows/stock/reorder-point";

const ListQuery = z.object({
  variant_id: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

/** `location_id` null = over all locations; `quantity` null clears the point. */
const SetBody = z
  .object({
    variant_id: z.string().min(1),
    location_id: z.string().min(1).nullable(),
    quantity: z.number().int().min(0).max(1_000_000).nullable(),
  })
  .strict();

function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value ?? {});
  if (parsed.success) return parsed.data;
  throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
}

/**
 * GET /admin/reorder-points?variant_id&limit&offset (`stock.view`, issue 316): the reorder
 * points, as { reorder_points: [{id, variant_id, location_id, quantity}], count }.
 * `location_id` null is the point over all locations.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const q = parse(ListQuery, req.query);
  const [rows, count] = await req.scope
    .resolve<ReorderPointModuleService>(REORDER_POINT_MODULE)
    .listAndCountReorderPoints(q.variant_id ? { variant_id: q.variant_id } : {}, {
      order: { variant_id: "ASC", location_id: "ASC" },
      take: q.limit,
      skip: q.offset,
    });
  res.json({ reorder_points: rows.map(pointOf), count, limit: q.limit, offset: q.offset });
}

/**
 * POST /admin/reorder-points {variant_id, location_id, quantity} (`stock.edit`): sets the point
 * of a variant at one location, or over all locations with `location_id: null`; `quantity: null`
 * clears it. Staff limited to a location may write their own location's point only (not the
 * all-locations one). Audited as `reorder_point.set` / `reorder_point.clear`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = parse(SetBody, req.body);
  const { result } = await withReorderPointLock(req.scope, body.variant_id, () =>
    setReorderPointWorkflow(req.scope).run({ input: { ...body, actor: auditActor(req) } }),
  );
  res.json({ reorder_point: result });
}
