import { S3Client } from "@aws-sdk/client-s3";
import type { ExecArgs } from "@medusajs/framework/types";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { unusedPrivateFiles } from "../lib/unused-private-files";

/**
 * `medusa exec ./src/scripts/unused-private-files.ts` (issue 1954)
 *
 * Lists the private files of contact tickets and quotations that no record uses: date, size and
 * key. Only lists, there is no way to delete with it. It writes to the terminal and not to the
 * log, because the list stays with whoever runs it. Steps: docs/runbooks/unused-private-files.md.
 */
export default async function listUnusedPrivateFiles({ container }: ExecArgs) {
  const {
    S3_ENDPOINT,
    S3_REGION,
    S3_PRIVATE_BUCKET,
    S3_PRIVATE_ACCESS_KEY_ID,
    S3_PRIVATE_SECRET_ACCESS_KEY,
  } = process.env;
  if (!S3_PRIVATE_BUCKET || !S3_PRIVATE_ACCESS_KEY_ID || !S3_PRIVATE_SECRET_ACCESS_KEY) {
    throw new Error("No private bucket is set up here (S3_PRIVATE_BUCKET and its two keys)");
  }
  const client = new S3Client({
    endpoint: S3_ENDPOINT,
    region: S3_REGION || "auto",
    credentials: {
      accessKeyId: S3_PRIVATE_ACCESS_KEY_ID,
      secretAccessKey: S3_PRIVATE_SECRET_ACCESS_KEY,
    },
  });
  const { checked, unused } = await unusedPrivateFiles(
    { client, bucket: S3_PRIVATE_BUCKET },
    container.resolve(ContainerRegistrationKeys.PG_CONNECTION) as never,
  );
  const lines = unused.map(
    (f) => `${f.stored.toISOString()}  ${Math.ceil(f.bytes / 1024)} KB  ${f.key}`,
  );
  lines.push(`${unused.length} of ${checked} files are used by no record. Nothing was changed.`);
  process.stdout.write(lines.join("\n") + "\n");
}
