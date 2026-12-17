import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../../lib/audit/actor";
import {
  finishOauth,
  OAUTH_PROVIDERS,
  type OauthProvider,
} from "../../../../../../lib/seo-metrics";

/**
 * GET /admin/seo/oauth/:provider/callback (`content.publish`).
 * Exchanges the code at once and redirects to a clean /app/seo. The code is not logged or stored.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const provider = req.params.provider as OauthProvider;
  const clean = "/app/seo";
  if (!Object.hasOwn(OAUTH_PROVIDERS, provider)) {
    res.redirect(clean);
    return;
  }
  const code = typeof req.query.code === "string" ? req.query.code : undefined;
  const state = typeof req.query.state === "string" ? req.query.state : undefined;
  const next = await finishOauth(req.scope, provider, { code, state }, fetch, auditActor(req));
  res.redirect(next);
}
