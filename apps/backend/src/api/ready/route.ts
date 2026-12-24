import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { checkRedis, withTimeout, type Check } from "../../lib/redis-check";

async function checkPostgres(req: MedusaRequest): Promise<Check> {
  try {
    const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
    await withTimeout(pg.raw("select 1"));
    return "ok";
  } catch {
    return "down";
  }
}

/**
 * GET /ready: 200 when Postgres and Redis answer, 503 naming the failing dependency.
 * Medusa's own GET /health is a static liveness "OK" and cannot be overridden, so
 * monitoring and the deploy smoke test use /ready for dependencies.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const [postgres, redis] = await Promise.all([checkPostgres(req), checkRedis()]);
  const healthy = postgres === "ok" && redis !== "down";
  res.status(healthy ? 200 : 503).json({ status: healthy ? "ok" : "error", postgres, redis });
}
