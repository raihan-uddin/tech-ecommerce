import { randomBytes } from "node:crypto";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { builderEnabled } from "../../../../lib/builder";
import { MetricBody } from "../../../../lib/builder/insights";
import { dhakaToday } from "../../../../lib/builder-lead";

type Pg = { raw: (sql: string, bindings?: unknown[]) => Promise<unknown> };

/**
 * POST /store/builder/metrics {kind, event} (issue 569): the builder page reports that a build
 * started or reached a step, for the insights panel in admin. Internal: the public API host does
 * not serve it (infra/caddy/Caddyfile); the storefront server calls it over the Docker network,
 * passing the visitor's IP on for the rate limit only.
 *
 * Kept: one count per Dhaka day, builder and event. Not kept: the IP, cookies, a visitor or
 * session id, or any text from the request (both values must be on the fixed list). A body that
 * is not on the list, a switched-off builder and a database error all get the same empty answer.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const body = MetricBody.safeParse(req.body);
  try {
    if (body.success && (await builderEnabled(req.scope))) {
      const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
      await pg.raw(
        `insert into builder_metric (id, day, kind, event, count)
         values (?, ?, ?, ?, 1)
         on conflict (day, kind, event) where deleted_at is null
         do update set count = builder_metric.count + 1, updated_at = now()`,
        [`bmet_${randomBytes(12).toString("hex")}`, dhakaToday(), body.data.kind, body.data.event],
      );
    }
  } catch {
    // Best effort: a missed count must never show on the builder page.
  }
  res.status(204).end();
}
