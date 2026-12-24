import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { isReadableName } from "../../../../../lib/rbac/matrix";
import { publicRole } from "../../../../../lib/rbac/public-role";
import { duplicateRoleWorkflow } from "../../../../../workflows/staff/roles";

const name = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .refine(isReadableName, "Type a name with ordinary letters or numbers.");
export const DuplicateRoleBody = z
  .object({ name: z.object({ en: name, bn: name }).strict() })
  .strict();

/**
 * POST /admin/roles/:key/duplicate {name: {en, bn}} (`staff.manage`, #287): a role of the shop's
 * own that starts with the same permissions. Keys only a default role may have are left out and
 * named in `left_out`. A name
 * another role has, whatever its capitals, is refused. The Owner and Developer roles cannot be duplicated.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof DuplicateRoleBody>>,
  res: MedusaResponse,
) {
  const { result } = await duplicateRoleWorkflow(req.scope).run({
    input: { key: req.params.key!, name: req.validatedBody.name, actor: auditActor(req) },
  });
  res.status(201).json({ role: publicRole(result.role), left_out: result.left_out });
}
