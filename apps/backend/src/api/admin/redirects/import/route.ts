import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../../lib/audit/actor";
import { loadClient } from "../../../../lib/client";
import {
  MAX_IMPORT_CHARS,
  MAX_IMPORT_ROWS,
  parseCsv,
  toImportRows,
} from "../../../../lib/redirects-import";
import {
  assertImportSize,
  importRedirectsWorkflow,
  planImport,
  reportOf,
} from "../../../../workflows/redirect/redirect-import";

export const ImportRedirectsBody = z
  .object({
    csv: z.string().min(1).max(MAX_IMPORT_CHARS),
    /** true: check the file and report, write nothing. */
    dry_run: z.boolean().default(false),
  })
  .strict();

/**
 * POST /admin/redirects/import {csv, dry_run?} (`content.publish`): the old site's URL map as CSV
 * text, columns `from,to,type` (type 301 by default; 410 leaves `to` empty). Each row is checked
 * like the admin form; refused rows come back with their line and the reason, the others are
 * saved (or only counted when `dry_run`). Every saved rule is audited.
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof ImportRedirectsBody>>,
  res: MedusaResponse,
) {
  const { csv, dry_run } = req.validatedBody;
  const rows = toImportRows(parseCsv(csv));
  assertImportSize(rows, MAX_IMPORT_ROWS);
  const client = (await loadClient()) as unknown as { locales: string[]; defaultLocale: string };
  const locales = [client.defaultLocale, ...client.locales];

  if (dry_run) {
    const { plan } = await planImport(req.scope, rows, locales);
    res.json({ dry_run: true, ...reportOf(plan) });
    return;
  }
  const { result } = await importRedirectsWorkflow(req.scope).run({
    input: { rows, locales, actor: auditActor(req) },
  });
  res.status(201).json({ dry_run: false, ...result });
}
