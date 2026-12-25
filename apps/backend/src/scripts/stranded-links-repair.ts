import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { removeStrandedLinks, strandedLinks } from "../lib/stranded-links";

/**
 * `medusa exec ./src/scripts/stranded-links-repair.ts [apply]` (issue 2027)
 *
 * Removes links to a deleted stock location or a deleted delivery or pickup setup. A dry run
 * unless `apply` is given: it lists them and writes nothing. A second run finds nothing. Steps:
 * the runbook docs/runbooks/deleted-locations.md.
 */
export default async function strandedLinksRepair({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const apply = args.includes("apply");
  const tag = apply ? "" : "[dry run] ";
  const rows = await strandedLinks(container);
  if (apply) await removeStrandedLinks(container, rows);
  for (const r of rows) logger.info(`${tag}${r.name}: ${r.left_id} -> ${r.right_id}`);
  logger.info(
    `${tag}${rows.length} links to something deleted` +
      (apply ? " removed." : ". Nothing written: run again with apply."),
  );
}
