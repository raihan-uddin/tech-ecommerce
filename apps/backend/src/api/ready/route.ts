import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import Redis from "ioredis";
import { answerTypesReady } from "../../lib/rbac/answer-fields";

const TIMEOUT_MS = 2000;

type Check = "ok" | "down" | "not_configured";

function withTimeout<T>(p: Promise<T>): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS)),
  ]);
}

async function checkPostgres(req: MedusaRequest): Promise<Check> {
  try {
    const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION);
    await withTimeout(pg.raw("select 1"));
    return "ok";
  } catch {
    return "down";
  }
}

// One client for every probe (re-created only if REDIS_URL changes); it reconnects on its own.
let redis: { url: string; client: Redis } | undefined;

function redisClient(url: string): Redis {
  if (redis?.url !== url) {
    redis?.client.disconnect();
    const client = new Redis(url, {
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      connectTimeout: TIMEOUT_MS,
    });
    client.on("error", () => {}); // a failed probe is reported as "down", not logged per retry
    redis = { url, client };
  }
  return redis.client;
}

async function checkRedis(): Promise<Check> {
  const url = process.env.REDIS_URL;
  if (!url) return "not_configured";
  try {
    await withTimeout(redisClient(url).ping());
    return "ok";
  } catch {
    return "down";
  }
}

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
  const [postgres, redis] = await Promise.all([checkPostgres(req), checkRedis()]);
  const staff_lists = checkStaffLists(req);
  const healthy = postgres === "ok" && redis !== "down" && staff_lists === "ok";
  res.status(healthy ? 200 : 503).json({
    status: healthy ? "ok" : "error",
    postgres,
    redis,
    ...(staff_lists === "ok" ? {} : { staff_lists }),
  });
}
