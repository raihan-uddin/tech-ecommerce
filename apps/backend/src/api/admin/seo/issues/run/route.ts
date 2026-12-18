import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { auditActor } from "../../../../../lib/audit/actor";
import {
  runSeoIssuesReport,
  withIssuesLock,
  type SeoIssuesSnapshot,
} from "../../../../../lib/seo-issues";

const summary = (snapshot: SeoIssuesSnapshot) => ({
  generated_at: snapshot.generated_at,
  complete: snapshot.complete,
  last_outcome: snapshot.last_outcome,
  last_run_at: snapshot.last_run_at,
  counts: snapshot.counts,
  total: snapshot.total,
});

/**
 * POST /admin/seo/issues/run (`content.publish`, issue 529): builds the report now.
 * One run at a time (409). The body is the totals, not every row; the screen re-reads the list.
 * Audited as `seo.issues.run` (counts and outcome only).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const done = await withIssuesLock(() => runSeoIssuesReport(req.scope, auditActor(req)));
  if (!done) {
    res.status(409).json({ type: "not_allowed", message: "A report is already running." });
    return;
  }
  res.json(summary(done));
}
