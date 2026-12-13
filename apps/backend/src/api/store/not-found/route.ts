import { randomBytes } from "node:crypto";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { loadClient } from "../../../lib/client";
import { MAX_PATHS_PER_DAY, normalizeHitPath, referrerHost } from "../../../lib/not-found-log";

export const NotFoundBody = z
  .object({
    path: z.string().max(500),
    referrer: z.string().max(2000).optional(),
  })
  .strict();

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};

/**
 * POST /store/not-found {path, referrer?} (issue 517): the storefront's 404 page reports a missing
 * address. Internal: the public API host does not serve it (infra/caddy/Caddyfile); the storefront
 * server calls it over the Docker network, passing the visitor's IP on for the rate limit.
 *
 * Kept: the path (no query string), the UTC day, a count, and the referrer's host. Not kept: the
 * IP, cookies or anything about the person. A path that is not worth a row, or one that would be
 * the {MAX_PATHS_PER_DAY}th different path of the day, is ignored with the same answer.
 */
export async function POST(req: MedusaRequest<z.infer<typeof NotFoundBody>>, res: MedusaResponse) {
  const client = (await loadClient()) as unknown as { locales: string[]; defaultLocale: string };
  const path = normalizeHitPath(req.validatedBody.path, [client.defaultLocale, ...client.locales]);
  if (path) {
    const pg = req.scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;
    const day = new Date().toISOString().slice(0, 10);
    const known = await pg.raw(
      `select 1 from not_found_hit where path = ? and day = ? and deleted_at is null`,
      [path, day],
    );
    let room = true;
    if (!known.rows.length) {
      const today = await pg.raw(
        `select count(*)::int as n from not_found_hit where day = ? and deleted_at is null`,
        [day],
      );
      room = Number(today.rows[0]?.n ?? 0) < MAX_PATHS_PER_DAY;
    }
    if (room) {
      await pg.raw(
        `insert into not_found_hit (id, path, day, count, last_seen, referrer)
         values (?, ?, ?, 1, now(), ?)
         on conflict (path, day) where deleted_at is null
         do update set count = not_found_hit.count + 1, last_seen = now(),
           referrer = coalesce(excluded.referrer, not_found_hit.referrer), updated_at = now()`,
        [
          `nfh_${randomBytes(12).toString("hex")}`,
          path,
          day,
          referrerHost(req.validatedBody.referrer),
        ],
      );
    }
  }
  res.status(202).json({ ok: true });
}
