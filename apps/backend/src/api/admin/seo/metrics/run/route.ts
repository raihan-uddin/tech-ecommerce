import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import { cooldownLeft, loadSeoState, runSeoMetrics } from "../../../../../lib/seo-metrics";

/**
 * POST /admin/seo/metrics/run (`content.publish`, issue 587).
 * Refreshes the snapshot. Audited as seo.metrics.refresh. Refused (429, not audited) within
 * 5 minutes of the last run, and 409 while a run is going. Tests do not call Google.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const state = await loadSeoState(req.scope);
  if (cooldownLeft(state.metrics.last_run_at) > 0) {
    res.status(429).json({
      type: "not_allowed",
      message: "Metrics were refreshed in the last 5 minutes. Try again later.",
    });
    return;
  }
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
