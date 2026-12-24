import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { staffAccess } from "../../../../lib/rbac/guard";
import { MATRIX, OWNER_ROLE } from "../../../../lib/rbac/matrix";
import { hiddenMenu } from "../../../../lib/rbac/menu";

/**
 * GET /admin/me/permissions: the signed-in staff member's role and permission keys, so admin
 * widgets can hide what the role cannot use (`usePermission`). `hidden_menu` lists the menu
 * links whose page the role cannot open. `support_ends_at`: when the support access of a
 * Developer account ends (issue 291), for the banner; never its reason. The server still enforces.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const access = staffAccess(req);
  res.json({
    role: access.role,
    permissions: access.role === OWNER_ROLE ? MATRIX.keys : [...access.permissions].sort(),
    support_ends_at: access.support_ends_at ?? null,
    hidden_menu: await hiddenMenu(access, req.scope),
  });
}
