import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { canRedirectFrom, normalizeRedirectPath } from "../../../lib/redirects";
import { REDIRECT_MODULE } from "../../../modules/redirect";
import type RedirectModuleService from "../../../modules/redirect/service";
import {
  createRedirectWorkflow,
  REDIRECT_FIELDS,
} from "../../../workflows/redirect/redirect-admin";

const path = z.string().transform((v, ctx) => {
  const p = normalizeRedirectPath(v);
  if (p) return p;
  ctx.addIssue({
    code: "custom",
    message: "Enter a path on this site that starts with / (no domain, no ? or #, not under /bn).",
  });
  return z.NEVER;
});

export const CreateRedirectBody = z
  .object({ from_path: path, to_path: path })
  .strict()
  .refine((b) => b.from_path !== b.to_path, { message: "The old and the new path are the same." })
  .refine((b) => canRedirectFrom(b.from_path), {
    message: "This old path cannot be redirected (home page or a system path).",
  })
  // The storefront proxy does not run for file-like paths (images, .html …).
  .refine((b) => !b.from_path.split("/").at(-1)!.includes("."), {
    message: "Old paths that end in a file name (with a dot) cannot be redirected.",
  });

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/** GET /admin/redirects?q&limit&offset (`content.view`): by old path; `q` matches either path. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = ListQuery.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, parsed.error.issues[0]!.message);
  }
  const { q, limit, offset } = parsed.data;
  const like = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const [redirects, count] = await req.scope
    .resolve<RedirectModuleService>(REDIRECT_MODULE)
    .listAndCountRedirects(
      like ? { $or: [{ from_path: { $ilike: like } }, { to_path: { $ilike: like } }] } : {},
      { select: [...REDIRECT_FIELDS], order: { from_path: "ASC" }, take: limit, skip: offset },
    );
  res.json({ redirects, count, limit, offset });
}

/**
 * POST /admin/redirects {from_path, to_path} (`content.publish`): a new 301 rule. Refused (400)
 * for a path that already has one, or when it would make a loop. Audited.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CreateRedirectBody>>,
  res: MedusaResponse,
) {
  const { result } = await createRedirectWorkflow(req.scope).run({
    input: { data: req.validatedBody, actor: auditActor(req) },
  });
  res.status(201).json({ redirect: result });
}
