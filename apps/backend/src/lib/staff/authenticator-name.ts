import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { Modules } from "@medusajs/framework/utils";
import { loadClient } from "../client";

type Signed = MedusaRequest & {
  auth_context?: { actor_id?: string; actor_type?: string };
  validatedBody?: unknown;
};

/**
 * POST /auth/mfa/factors: the entry in the person's authenticator app names the shop and their
 * email (issue 2137), not "Medusa: Authenticator app". Only a name: codes do not depend on it.
 */
export async function authenticatorName(
  req: MedusaRequest,
  _res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const { auth_context: who, validatedBody } = req as Signed;
  if (who?.actor_type !== "user" || !who.actor_id) return next();
  const [user] = await req.scope
    .resolve(Modules.USER)
    .listUsers({ id: who.actor_id }, { select: ["id", "email"], take: 1 });
  const { displayName } = (await loadClient()) as unknown as { displayName?: string };
  for (const body of [req.body, validatedBody]) {
    if (!body || typeof body !== "object") continue;
    if (displayName) Object.assign(body, { issuer: displayName });
    if (user) Object.assign(body, { label: user.email });
  }
  next();
}
