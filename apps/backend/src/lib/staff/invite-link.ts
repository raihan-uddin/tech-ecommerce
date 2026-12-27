import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import type { MedusaContainer } from "@medusajs/framework/types";
import type { StaffAccess } from "../../modules/staff-rbac/service";
import { can } from "../rbac/guard";
import { locationScopeProblem, type ScopeProblem } from "../rbac/location-scope";
import { LIMITED_INVITE_ROLES } from "../rbac/matrix";

/**
 * Copying an invite link follows the same rule as inviting (issue 2137): without `staff.manage`,
 * only for a role and a location that `access` may invite for. `given` is the role kept for the
 * invite; none (an invite made through core) = refused. Returns what to tell the caller, or null.
 */
export async function inviteLinkProblem(
  container: MedusaContainer,
  access: StaffAccess,
  given: { role_key: string; location_id?: string | null } | undefined,
): Promise<ScopeProblem | null> {
  if (can(access, "staff.manage")) return null;
  if (!given || !LIMITED_INVITE_ROLES.includes(given.role_key)) {
    return {
      status: 403,
      message: "You can copy the link of a Sales / Showroom or Warehouse / Stock invite only.",
    };
  }
  const problem = await locationScopeProblem(container, access, given.role_key, given.location_id);
  return problem && { ...problem, status: 403 };
}

/** On core's invite answers: without the token. The email carries it, or "Copy link" (logged). */
export function hideInviteToken(
  _req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const json = res.json.bind(res);
  res.json = (body: unknown) => {
    const { invite, invites } = (body ?? {}) as { invite?: object; invites?: object[] };
    for (const one of [invite, ...(invites ?? [])]) {
      if (one) delete (one as { token?: unknown }).token;
    }
    return json(body);
  };
  next();
}
