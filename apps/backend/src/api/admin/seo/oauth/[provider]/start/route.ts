import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { OAUTH_PROVIDERS, startOauth, type OauthProvider } from "../../../../../../lib/seo-metrics";

/** GET /admin/seo/oauth/:provider/start (`content.publish`). Redirects to Google. No secret in the URL. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const provider = req.params.provider as OauthProvider;
  if (!Object.hasOwn(OAUTH_PROVIDERS, provider)) {
    res.status(404).json({ type: "not_found", message: "Unknown search account." });
    return;
  }
  const started = await startOauth(req.scope, provider, process.env);
  if ("error" in started) {
    res.status(409).json({ type: "not_allowed", message: started.error });
    return;
  }
  res.redirect(started.url);
}
