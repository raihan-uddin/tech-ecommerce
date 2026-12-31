import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { LEFT_OUT } from "../../../lib/staff/sign-in-log";
import { STAFF_RBAC_MODULE } from "../../../modules/staff-rbac";
import type StaffRbacModuleService from "../../../modules/staff-rbac/service";

const Query = z.object({
  action: z.string().max(60).optional(),
  /** A staff user's id, or `none`: the rows without a staff account. */
  user_id: z.string().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/**
 * GET /admin/sign-in-log (`staff.manage`, issue 288): the staff sign-in log, newest first, by
 * action and by staff user. Read-only; rows are deleted after 180 days. `email_hash` stays in the
 * table: it says nothing to a person.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Query.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_data", message: z.prettifyError(parsed.error) });
    return;
  }
  const { action, user_id, limit, offset } = parsed.data;
  const [rows, count] = await req.scope
    .resolve<StaffRbacModuleService>(STAFF_RBAC_MODULE)
    .listAndCountStaffSignInLogs(
      {
        // The rows about left-out entries belong to nobody, and some count tries of staff.
        ...(user_id === "none" ? { user_id: null, action: { $ne: LEFT_OUT } } : {}),
        ...(user_id && user_id !== "none" ? { user_id } : {}),
        ...(action ? { action } : {}),
      },
      {
        select: ["id", "action", "user_id", "detail", "ip", "user_agent", "created_at"],
        order: { created_at: "DESC", id: "DESC" },
        take: limit,
        skip: offset,
      },
    );
  res.json({ entries: rows, count, limit, offset });
}
