import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { newAdmin } from "../../../../lib/new-admin";
import { staffAccess } from "../../../../lib/rbac/guard";
import { MATRIX, OWNER_ROLE } from "../../../../lib/rbac/matrix";
import { hiddenMenu } from "../../../../lib/rbac/menu";
import { twoFactorStep } from "../../../../lib/staff/two-factor";

/**
 * GET /admin/me/permissions: the signed-in staff member's role and permission keys, so admin
 * widgets can hide what the role cannot use (`usePermission`). `hidden_menu` lists the menu
 * links whose page the role cannot open. `two_factor` is what the person still has to do when the
 * role requires two-factor authentication: `setup`, `sign_in` (again, with a code) or null (issue
 * 289). `support_ends_at`: when the support access of a Developer account ends (issue 291), for the
 * banner; never its reason. The server still enforces.
 * `new_admin`: where the new admin is, for links to it (issue 384); null while it is off, and for
 * someone its sign-in would turn away: it has no second step yet (issue 2309).
 */
export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const access = staffAccess(req);
  const panel = newAdmin();
  const step =
    access.mfa_required || panel ? await twoFactorStep(req.scope, req.auth_context) : null;
  res.json({
    role: access.role,
    permissions: access.role === OWNER_ROLE ? MATRIX.keys : [...access.permissions].sort(),
    support_ends_at: access.support_ends_at ?? null,
    hidden_menu: await hiddenMenu(access, req.scope),
    two_factor: access.mfa_required ? step : null,
    // "setup" = no two-factor on this login, so the password alone signs them in there.
    new_admin: !access.mfa_required && step === "setup" ? panel : null,
  });
}
