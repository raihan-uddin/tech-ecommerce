import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { REDIRECT_MODULE } from "../../../modules/redirect";
import type RedirectModuleService from "../../../modules/redirect/service";
import { MAX_REDIRECTS } from "../../../workflows/redirect/redirect-admin";

/**
 * GET /store/redirects: every rule as {from_path, to_path, type} (type 301, or 410 with no to_path), for the storefront proxy (it
 * keeps the list in memory for a short time). Paths only, nothing private; the public API host
 * does not serve it (infra/caddy/Caddyfile): the storefront asks over the internal network.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "no-store");
  const redirects = await req.scope
    .resolve<RedirectModuleService>(REDIRECT_MODULE)
    .listRedirects({}, { select: ["from_path", "to_path", "type"], take: MAX_REDIRECTS });
  // A "gone" rule (type 410) has no to_path. An older storefront skips rows without one.
  res.json({
    redirects: redirects.map((r) => ({
      from_path: r.from_path,
      to_path: r.type === "410" ? null : r.to_path,
      type: r.type === "410" ? "410" : "301",
    })),
  });
}
