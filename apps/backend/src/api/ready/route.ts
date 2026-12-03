import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import Redis from "ioredis";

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

async function checkRedis(): Promise<Check> {
  const url = process.env.REDIS_URL;
  if (!url) return "not_configured";
  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 0,
    connectTimeout: TIMEOUT_MS,
  });
  client.on("error", () => {});
  try {
    await withTimeout(client.connect().then(() => client.ping()));
    return "ok";
  } catch {
    return "down";
  } finally {
    client.disconnect();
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
