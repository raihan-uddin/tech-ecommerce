import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { staffAccess } from "../../../../lib/rbac/guard";
import { MATRIX, OWNER_ROLE } from "../../../../lib/rbac/matrix";

/**
 * GET /admin/me/permissions: the signed-in staff member's role and permission keys, so admin
 * widgets can hide what the role cannot use (`usePermission`). The server still enforces.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const access = staffAccess(req);
  res.json({
    role: access.role,
    permissions: access.role === OWNER_ROLE ? MATRIX.keys : [...access.permissions].sort(),
  });
}
