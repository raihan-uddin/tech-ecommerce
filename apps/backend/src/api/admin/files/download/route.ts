import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError, Modules } from "@medusajs/framework/utils";
import { deny, satisfies, staffAccess } from "../../../../lib/rbac/guard";
import { fileNeed } from "../../../../lib/rbac/route-table";

/** A private file key: `private/` plus safe characters only. */
const PRIVATE_KEY = /^private\/[a-z0-9_-][a-z0-9._-]*$/i;

/**
 * GET /admin/files/download?id=private/<name>: the stable download link that export
 * notifications point to (#22, #285). Checks the export key for this file (fileNeed), then
 * redirects to a freshly presigned URL, so the link works hours later and never outlives the
 * staff member's permission.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const id = typeof req.query.id === "string" ? req.query.id : "";
  if (!PRIVATE_KEY.test(id)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, "id must be a private file id");
  }
  const need = fileNeed(id);
  if (!satisfies(staffAccess(req), need)) {
    return deny(req, res, `Your role (${staffAccess(req).role}) does not allow this.`, need.all);
  }
  const file = await req.scope.resolve(Modules.FILE).retrieveFile(id);
  res.redirect(302, file.url);
}
