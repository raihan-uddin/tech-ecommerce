import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { z } from "@medusajs/framework/zod";
import { auditActor } from "../../../lib/audit/actor";
import { refusalText } from "../../../lib/plain-path";
import { can, staffAccess } from "../../../lib/rbac/guard";
import {
  MAX_SPEC_CHARS,
  planSpecImport,
  ROW_NOT_SAVED,
  type SpecRowError,
} from "../../../lib/spec-import";
import { setProductAttributesWorkflow } from "../../../workflows/attribute/set-product-attributes";

export const SpecImportBody = z
  .object({
    csv: z.string().min(1).max(MAX_SPEC_CHARS),
    /** true: check the file and report, write nothing. */
    dry_run: z.boolean().default(false),
  })
  .strict();

/**
 * POST /admin/spec-import {csv, dry_run?} (`catalogue.edit_content` or `catalogue.edit`, issue
 * 1080): product spec values in bulk. Columns: `handle` (or `sku`), then attribute keys; an empty
 * cell leaves the value, `-` clears it, `a|b` lists several values (lib/spec-import.ts). A bad
 * header refuses the file (400); a door field's column (issue 606) needs `builder.edit` (403). Each refused row comes back with its line and the reason; the
 * others are saved one product at a time through the spec editor's workflow (audited, search
 * re-synced), or only counted when `dry_run`.
 * → { dry_run, updated, unchanged, errors: [{line, ref, error}] }
 */
export async function POST(
  req: MedusaRequest<z.infer<typeof SpecImportBody>>,
  res: MedusaResponse,
) {
  const { csv, dry_run } = req.validatedBody;
  const may_edit_door_facts = can(staffAccess(req), "builder.edit");
  const plan = await planSpecImport(req.scope, csv, may_edit_door_facts);
  if (dry_run) {
    res.json({
      dry_run: true,
      updated: plan.updates.length,
      unchanged: plan.unchanged,
      errors: plan.errors,
    });
    return;
  }
  const actor = auditActor(req);
  const errors: SpecRowError[] = [...plan.errors];
  let updated = 0;
  for (const u of plan.updates) {
    try {
      await setProductAttributesWorkflow(req.scope).run({
        input: { product_id: u.product_id, values: u.values, actor, may_edit_door_facts },
      });
      updated++;
    } catch (err) {
      // One product failing (deleted meanwhile, audit down) never stops the rest.
      const refused = refusalText(err);
      if (!refused) req.scope.resolve(ContainerRegistrationKeys.LOGGER).error(err as Error);
      errors.push({ line: u.line, ref: u.ref, error: refused ?? ROW_NOT_SAVED });
    }
  }
  errors.sort((a, b) => a.line - b.line);
  res.json({ dry_run: false, updated, unchanged: plan.unchanged, errors });
}
