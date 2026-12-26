import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { answerTypesReady } from "../../lib/rbac/answer-fields";
import { checkPostgres, checkRedis, type Check } from "../../lib/redis-check";

/** The admin's lists for staff need Medusa's types (lib/rbac/answer-fields.ts). */
function checkStaffLists(req: MedusaRequest): Check {
  let reason = "types or links are missing";
  try {
    if (answerTypesReady()) return "ok";
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  req.scope
    .resolve(ContainerRegistrationKeys.LOGGER)
    .error(`[rbac] staff lists do not work, only the Owner's do: ${reason}`);
  return "down";
}

/**
 * GET /ready: 200 when Postgres and Redis answer and staff lists work, 503 naming what fails.
 * Medusa's own GET /health is a static liveness "OK" and cannot be overridden, so
 * monitoring and the deploy smoke test use /ready for dependencies.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [postgres, redis] = await Promise.all([
    checkPostgres(req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION)),
    checkRedis(),
  ]);
  const staff_lists = checkStaffLists(req);
  const healthy = postgres === "ok" && redis !== "down" && staff_lists === "ok";
  res.status(healthy ? 200 : 503).json({
    status: healthy ? "ok" : "error",
    postgres,
    redis,
    ...(staff_lists === "ok" ? {} : { staff_lists }),
  });
}
