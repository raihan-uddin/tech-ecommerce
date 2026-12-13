import type { MedusaContainer } from "@medusajs/framework/types";
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { recordAudits } from "../../../../lib/audit/record";
import {
  NOT_FOUND_RETENTION_DAYS,
  suggestTarget,
  type Suggestion,
  type SuggestionCandidate,
} from "../../../../lib/not-found-log";
import {
  categoryPublicPaths,
  categoryIsPublic,
  normalizeRedirectPath,
  type CategoryHandleRow,
} from "../../../../lib/redirects";
import { REDIRECT_MODULE } from "../../../../modules/redirect";
import type RedirectModuleService from "../../../../modules/redirect/service";
import { MAX_REDIRECTS } from "../../../../workflows/redirect/redirect-admin";

type Pg = {
  raw: (
    sql: string,
    bindings?: unknown[],
  ) => Promise<{ rows: Record<string, unknown>[]; rowCount?: number }>;
};
const pgOf = (c: MedusaContainer) =>
  c.resolve(ContainerRegistrationKeys.PG_CONNECTION) as unknown as Pg;

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export type NotFoundEntry = {
  path: string;
  hits: number;
  last_seen: string;
  referrer: string | null;
  suggestion: Suggestion | null;
};

// The suggestion candidates (every public category and published product) change rarely and
// cost two reads; keep them for a few minutes per server process.
const CANDIDATE_TTL_MS = 5 * 60_000;
let candidateCache: { at: number; list: SuggestionCandidate[] } | undefined;

/** Public categories (full paths) and published products (`/{handle}`), as redirect targets. */
export async function loadCandidates(container: MedusaContainer): Promise<SuggestionCandidate[]> {
  if (candidateCache && Date.now() - candidateCache.at < CANDIDATE_TTL_MS)
    return candidateCache.list;
  const product = container.resolve(Modules.PRODUCT);
  const categories = (await product.listProductCategories(
    {},
    { select: ["id", "handle", "parent_category_id", "is_active", "is_internal"], take: null },
  )) as CategoryHandleRow[];
  const byId = new Map(categories.map((c) => [c.id, c]));
  const paths = categoryPublicPaths(categories);
  const list: SuggestionCandidate[] = [];
  for (const c of categories) {
    const path = paths.get(c.id);
    if (path && categoryIsPublic(c.id, byId))
      list.push({ path, handle: c.handle, kind: "category" });
  }
  const products = (await product.listProducts(
    { status: "published" },
    { select: ["handle"], take: null },
  )) as { handle: string }[];
  for (const p of products) {
    if (p.handle) list.push({ path: `/${p.handle}`, handle: p.handle, kind: "product" });
  }
  candidateCache = { at: Date.now(), list };
  return list;
}

/** Test helper. */
export function resetNotFoundCandidates() {
  candidateCache = undefined;
}

/**
 * GET /admin/redirects/not-found?q&limit (`content.view`): the missing addresses of the last
 * {NOT_FOUND_RETENTION_DAYS} days, most asked for first, each with how often, when last, which
 * site linked to it (host), and the closest category or product as a suggested target. A path that
 * already has a rule (301 or 410) is not listed.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = ListQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, parsed.error.issues[0]!.message);
  }
  const { q, limit } = parsed.data;
  const cutoff = new Date(Date.now() - NOT_FOUND_RETENTION_DAYS * 86_400_000)
    .toISOString()
    .slice(0, 10);
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const { rows } = await pgOf(req.scope).raw(
    `select path, sum(count)::int as hits, max(last_seen) as last_seen,
            (array_agg(referrer order by last_seen desc) filter (where referrer is not null))[1] as referrer
       from not_found_hit
      where deleted_at is null and day >= ? ${like ? "and path ilike ?" : ""}
      group by path
      order by hits desc, last_seen desc
      limit ?`,
    like ? [cutoff, like, limit + 500] : [cutoff, limit + 500],
  );
  // Drop paths that have a rule now. Over-fetched above so a page is still full.
  const ruled = new Set(
    (
      (await req.scope
        .resolve<RedirectModuleService>(REDIRECT_MODULE)
        .listRedirects({}, { select: ["from_path"], take: MAX_REDIRECTS })) as {
        from_path: string;
      }[]
    ).map((r) => r.from_path),
  );
  const open = rows.filter((r) => !ruled.has(String(r.path))).slice(0, limit);
  const candidates = open.length ? await loadCandidates(req.scope) : [];
  const entries: NotFoundEntry[] = open.map((r) => ({
    path: String(r.path),
    hits: Number(r.hits),
    last_seen: new Date(String(r.last_seen)).toISOString(),
    referrer: r.referrer ? String(r.referrer) : null,
    suggestion: suggestTarget(String(r.path), candidates),
  }));
  res.json({ entries, days: NOT_FOUND_RETENTION_DAYS });
}

export const DismissBody = z
  .object({
    path: z.string().transform((v, ctx) => {
      const p = normalizeRedirectPath(v);
      if (p) return p;
      ctx.addIssue({ code: "custom", message: "Not a path on this site." });
      return z.NEVER;
    }),
  })
  .strict();

/**
 * POST /admin/redirects/not-found {path} (`content.publish`): remove a path from the 404 log (a
 * scanner's probe, a typo nobody needs). Audited. It comes back if visitors ask for it again.
 */
export async function POST(req: MedusaRequest<z.infer<typeof DismissBody>>, res: MedusaResponse) {
  const { path } = req.validatedBody;
  const r = await pgOf(req.scope).raw(`delete from not_found_hit where path = ?`, [path]);
  await recordAudits(req.scope, auditActor(req), [
    {
      action: "redirect.not_found.dismiss",
      entity_type: "not_found_path",
      entity_id: path,
      before: { path, rows: r.rowCount ?? 0 },
    },
  ]);
  res.json({ path, dismissed: true });
}
