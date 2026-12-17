import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { loadSeoState, runSeoMetrics } from "../../../../../lib/seo-metrics";

/**
 * POST /admin/seo/metrics/run (`content.publish`, issue 587).
 * Refreshes the snapshot. Audited as seo.metrics.refresh. A second run is 409 and not audited.
 * Uses the saved connectors. Tests do not call this against Google.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const outcome = await runSeoMetrics(req.scope, fetch, auditActor(req));
  if (outcome === "busy") {
    res.status(409).json({
      type: "not_allowed",
      message: "A metrics refresh is already running.",
    });
    return;
  }
  res.json({ outcome, ...(await loadSeoState(req.scope)) });
}
