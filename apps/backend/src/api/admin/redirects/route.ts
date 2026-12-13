import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { loadClient } from "../../../lib/client";
import { canRedirectFrom, hasLocalePrefix, normalizeRedirectPath } from "../../../lib/redirects";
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
    message: "Enter a path on this site that starts with / (no domain, no ? or #).",
  });
  return z.NEVER;
});

/**
 * `type` 301 (default) sends the old path to `to_path`; `type` 410 says the page is gone for
 * good and takes no `to_path` (issue 517).
 */
export const CreateRedirectBody = z
  .object({
    from_path: path,
    to_path: path.optional(),
    type: z.enum(["301", "410"]).default("301"),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.type === "301" && !b.to_path) {
      ctx.addIssue({ code: "custom", path: ["to_path"], message: "Enter the new path." });
    }
    if (b.type === "410" && b.to_path) {
      ctx.addIssue({
        code: "custom",
        path: ["to_path"],
        message: "A page that is gone has no new path.",
      });
    }
    if (b.to_path && b.from_path === b.to_path) {
      ctx.addIssue({
        code: "custom",
        path: ["to_path"],
        message: "The old and the new path are the same.",
      });
    }
    if (!canRedirectFrom(b.from_path)) {
      ctx.addIssue({
        code: "custom",
        path: ["from_path"],
        message: "This old path cannot be redirected (home page or a system path).",
      });
    }
    // The storefront proxy does not run for file-like paths (images, .html …).
    if (b.from_path.split("/").at(-1)!.includes(".")) {
      ctx.addIssue({
        code: "custom",
        path: ["from_path"],
        message: "Old paths that end in a file name (with a dot) cannot be redirected.",
      });
    }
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
 * POST /admin/redirects {from_path, to_path} or {from_path, type: "410"} (`content.publish`): a
 * new 301 rule, or a "gone" (410) rule. Refused (400) for a path that already has one, or when a
 * 301 would make a loop. Audited.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof CreateRedirectBody>>,
  res: MedusaResponse,
) {
  // Rules have no locale prefix: not /bn/…, and not the default locale's /en/… either.
  const client = (await loadClient()) as unknown as { locales: string[]; defaultLocale: string };
  const locales = [client.defaultLocale, ...client.locales];
  const { from_path, to_path } = req.validatedBody;
  if (hasLocalePrefix(from_path, locales) || (to_path && hasLocalePrefix(to_path, locales))) {
    throw new MedusaError(
      MedusaError.Types.INVALID_DATA,
      `Leave out the language prefix (/${locales.join(", /")}): one rule covers every language.`,
    );
  }
  const { result } = await createRedirectWorkflow(req.scope).run({
    input: { data: req.validatedBody, actor: auditActor(req) },
  });
  res.status(201).json({ redirect: result });
}
