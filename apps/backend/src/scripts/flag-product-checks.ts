import { readFileSync } from "node:fs";
import path from "node:path";
import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { loadClient, loadImportSource } from "../lib/client";
import { parseCheckCsv } from "../lib/product-check-import";
import { getCheck } from "../lib/product-check-store";
import { flagProductCheckWorkflow } from "../workflows/product-check/product-check";

/**
 * `CLIENT=<id> medusa exec ./src/scripts/flag-product-checks.ts [apply] [file=<path>]`
 *
 * Flags products for a staff data check from a CSV: `handle,reasons,note,draft` (reasons
 * separated by `|`, `draft` yes or no). Defaults to `clients/<id>/import/product-checks.csv`.
 * A dry run unless `apply` is given (`medusa exec` rejects `--apply`): it prints what would happen and writes
 * nothing. With `draft` yes the product is set to draft through the core update workflow, so the
 * search index and the storefront cache follow. Safe to run twice: a product that already has
 * the same open check is left alone (a draft product stays draft). Writes the audit log as the
 * system.
 */
export default async function flagProductChecksScript({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const apply = args.some((a) => a === "--apply" || a === "apply");
  const arg = (name: string) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);

  const client = await loadClient();
  const { root } = await loadImportSource(client.id);
  const file = path.resolve(
    root,
    arg("file") ?? path.join("clients", client.id, "import", "product-checks.csv"),
  );
  const { rows, errors } = parseCheckCsv(readFileSync(file, "utf8"));
  const tag = apply ? "" : "[dry run] ";
  for (const e of errors) logger.error(`${tag}${e}`);

  const { data } = await container
    .resolve(ContainerRegistrationKeys.QUERY)
    .graph({ entity: "product", fields: ["id", "handle", "status"] });
  const byHandle = new Map(
    (data as { id: string; handle: string; status: string }[]).map((p) => [p.handle, p]),
  );

  const counts = { flagged: 0, unchanged: 0, drafted: 0, missing: 0 };
  for (const r of rows) {
    const product = byHandle.get(r.handle);
    if (!product) {
      counts.missing++;
      logger.warn(`${tag}line ${r.line}: no product with handle ${r.handle}`);
      continue;
    }
    const current = await getCheck(container, product.id);
    const same =
      current?.status === "open" &&
      current.note === (r.note ?? null) &&
      current.reasons.join("|") === r.reasons.join("|");
    const toDraft = r.draft && product.status !== "draft";
    if (same && !toDraft) {
      counts.unchanged++;
      continue;
    }
    logger.info(
      `${tag}${r.handle}: ${r.reasons.join("|")}${toDraft ? ", set to draft" : ""}` +
        `${r.note ? ` (${r.note})` : ""}`,
    );
    counts.flagged++;
    if (toDraft) counts.drafted++;
    if (apply) {
      await flagProductCheckWorkflow(container).run({
        input: {
          product_id: product.id,
          input: { reasons: r.reasons, ...(r.note ? { note: r.note } : {}), draft: r.draft },
          actor: { user_id: null, role: null },
        },
      });
    }
  }
  logger.info(
    `${tag}product checks: ${counts.flagged} to flag (${counts.drafted} to draft), ` +
      `${counts.unchanged} already flagged, ${counts.missing} not found, ${errors.length} bad lines` +
      `${apply ? "" : ". Nothing written: run again with --apply."}`,
  );
}
