import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { loadSeoState } from "../../../../lib/seo-metrics";

/** GET /admin/seo/metrics (`content.view`, issue 587). Counts and keywords. No credentials. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json(await loadSeoState(req.scope));
}
