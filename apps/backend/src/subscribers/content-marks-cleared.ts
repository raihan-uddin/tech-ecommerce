import type { SubscriberArgs, SubscriberConfig } from "@medusajs/framework";
import { recordAudit, type AuditInput } from "../lib/audit/record";
import { CONTENT_MARKS_CLEARED } from "../workflows/hooks/slug-redirects";

/**
 * The activity log says why a content mark is gone (issue 1739): one entry per product update
 * that cleared marks. Medusa holds the event until the whole workflow has succeeded and drops it
 * when it is undone, so the log, which cannot be corrected, never names a mark that was put back.
 * Throws when the entry cannot be written: the event bus tries again.
 */
export default async function contentMarksCleared({
  event: { data },
  container,
}: SubscriberArgs<AuditInput>) {
  await recordAudit(container, data);
}

export const config: SubscriberConfig = { event: CONTENT_MARKS_CLEARED };
