import { ListObjectsV2Command, type S3Client } from "@aws-sdk/client-s3";
import { PRIVATE_PREFIX } from "../modules/file-r2/service";

// Private files that no record uses (issue 1954). Only reads: the list is for a person to check.

/** Attachments of contact tickets and PDFs of quotations (lib/private-files.ts). */
const KINDS = ["contact-ticket-", "builder-quotation-"];
/** A file is stored shortly before its record is saved: what is younger than this is left out. */
const NEW_MS = 24 * 60 * 60 * 1000;

type Pg = {
  raw: (sql: string, bindings?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
};
export type UnusedFile = { key: string; bytes: number; stored: Date };

/**
 * The stored files of tickets and quotations whose key is in no record, soft-deleted records
 * included, and not on the list of files to delete. The storage is read first, so a record saved
 * meanwhile is seen.
 */
export async function unusedPrivateFiles(
  storage: { client: S3Client; bucket: string },
  pg: Pg,
  now = new Date(),
): Promise<{ checked: number; unused: UnusedFile[] }> {
  const stored: UnusedFile[] = [];
  let checked = 0;
  for (const kind of KINDS) {
    let from: string | undefined;
    do {
      const command = new ListObjectsV2Command({
        Bucket: storage.bucket,
        Prefix: PRIVATE_PREFIX + kind,
        ContinuationToken: from,
      });
      const page = await storage.client.send(command);
      for (const o of page.Contents ?? []) {
        checked++;
        if (!o.Key || !o.LastModified) continue;
        if (now.getTime() - o.LastModified.getTime() < NEW_MS) continue;
        stored.push({ key: o.Key, bytes: o.Size ?? 0, stored: o.LastModified });
      }
      from = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (from);
  }
  const { rows } = await pg.raw(
    `select attachment_key as key from contact_ticket where attachment_key is not null
     union select pdf_file_id from quotation where pdf_file_id is not null
     union select file_key from private_file_deletion`,
  );
  const used = new Set(rows.map((r) => r.key));
  return { checked, unused: stored.filter((f) => !used.has(f.key)) };
}
