import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { MedusaError } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { canonicalTargetProblem } from "../../../../lib/seo-canonical";

/** A path of this shop as the product SEO save accepts it (no query, fragment or spaces). */
const SITE_PATH = /^\/(?![/\\])[^\s\\?#]*$/;

const Query = z.object({
  path: z.string().trim().max(500),
  handle: z.string().trim().max(200).optional(),
});

/**
 * GET /admin/seo/canonical-check (`catalogue.view`, issue 1324): whether a product's canonical
 * override points at a page that should not be anyone's canonical.
 * Query: path (a path of this shop, as saved), handle (the product's own, never a problem).
 * → { problem: "noindex" | "redirected" | "missing" | null }. A path that is not a path of this
 * shop gets null here: the save refuses it with its own message. Nothing is written.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Query.safeParse(req.query);
  if (!parsed.success) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, z.prettifyError(parsed.error));
  }
  const { path, handle } = parsed.data;
  res.json({
    problem: SITE_PATH.test(path) ? await canonicalTargetProblem(req.scope, path, handle) : null,
  });
}
