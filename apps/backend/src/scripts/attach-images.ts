import { readFileSync } from "node:fs";
import path from "node:path";
import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { attachManifestImages, type MediaManifest } from "../lib/attach-images";
import { loadClient, loadImportSource } from "../lib/client";

/**
 * `CLIENT=<id> pnpm --filter @technova/backend import:images [dry-run] [file=<path>] [base=<url>]`
 * (#64, #65). Attaches the photos in `<outDir>/media-manifest.json` (from `media build`; upload
 * them with `media upload` first) to the products. `base` defaults to `S3_FILE_URL`, the public
 * media URL. Idempotent; never replaces images staff uploaded.
 */
export default async function attachImagesScript({ container, args }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER);
  const client = await loadClient();
  const dryRun = args.includes("dry-run");
  const arg = (name: string) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);

  const base = arg("base") ?? process.env.S3_FILE_URL;
  if (!base) throw new Error("Set S3_FILE_URL (the public media URL) or pass base=<url>");
  const { root: repoRoot, config } = await loadImportSource(client.id);
  const cfg = config as { outDir: string };
  const file = path.resolve(repoRoot, arg("file") ?? path.join(cfg.outDir, "media-manifest.json"));
  const manifest = JSON.parse(readFileSync(file, "utf8")) as MediaManifest;

  const { counts, rows } = await attachManifestImages(container, manifest, base, { dryRun });
  logger.info(
    `${dryRun ? "[dry run] " : ""}photos: ${counts.attached} attached, ${counts.unchanged} ` +
      `unchanged, ${counts.kept} kept (staff images), ${counts.missing} not in the store`,
  );
  if (counts.busy) {
    logger.warn(
      `${counts.busy} skipped: somebody else was changing their photos. Run import:images again.`,
    );
  }
  for (const r of rows.filter((r) => ["missing", "kept", "busy"].includes(r.action))) {
    logger.info(`  ${r.action}: ${r.external_id}${r.product_id ? ` (${r.product_id})` : ""}`);
  }
}
