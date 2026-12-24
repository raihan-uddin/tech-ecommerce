import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../../lib/audit/actor";
import { isDeniedForCustomRole, MATRIX } from "../../../../../lib/rbac/matrix";
import { publicRole } from "../../../../../lib/rbac/public-role";
import { setRolePermissionsWorkflow } from "../../../../../workflows/staff/roles";

export const RolePermissionsBody = z
  .object({
    permissions: z
      .array(
        z
          .string()
          .refine((k) => MATRIX.keys.includes(k), "Unknown permission.")
          .refine(
            (k) => !isDeniedForCustomRole(k),
            "A role made by the shop cannot have this permission.",
          ),
      )
      .max(100),
  })
  .strict();

/**
 * POST /admin/roles/:key/permissions {permissions} (`staff.manage`, #287): what one of the shop's
 * own roles may do; the list replaces the old one and counts from the next request on. Default
 * roles are refused.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof RolePermissionsBody>>,
  res: MedusaResponse,
) {
  const { result } = await setRolePermissionsWorkflow(req.scope).run({
    input: {
      key: req.params.key!,
      permissions: req.validatedBody.permissions,
      actor: auditActor(req),
    },
  });
  res.json({ role: publicRole(result) });
}
