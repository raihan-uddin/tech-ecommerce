import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";

/** POST /admin/api-keys/:id/revoke: at once, as the admin does it. A time for later is refused. */
export function revokeAtOnceOnly(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
) {
  const body = req.body as { revoke_in?: unknown } | null | undefined;
  if (body?.revoke_in == null) return next();
  res.status(400).json({
    type: MedusaError.Types.INVALID_DATA,
    message: "Not revoked: a key is revoked at once, without a time. Leave out “revoke_in”.",
  });
}
