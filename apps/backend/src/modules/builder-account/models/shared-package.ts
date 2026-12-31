import { model } from "@medusajs/framework/utils";
import { BUILDERS } from "../builders";

/**
 * A read-only shared builder package (issue 600; Figma P-11 244:14114), opened at `/b/{code}`.
 * `code` is 128 random bits (base64url, 22 characters) and the only way to find a row, so it
 * cannot be guessed. `request` (the answers and the parts the engine chose) is priced again on
 * every view; `lines_at_share` and `total_at_share` are the snapshot taken when it was shared, so
 * the page can say what changed since. No customer id, name, phone or email is ever stored: a
 * shared link is not personal data. `fingerprint` (sha256 of the request and the snapshot) gives
 * the same package at the same prices the same code, so repeated shares and PDF quotes add no rows.
 * A quotation's link has `quotation:{number}` instead: its own row, so staff can withdraw it alone
 * (issue 1786). Withdrawn = soft-deleted, with the fingerprint freed; its code never works again.
 * `last_viewed_at` (issue 1589) is when the link was last opened or shared again, written at most
 * once a day (null: not since it was made); `jobs/prune-shared-packages.ts` deletes rows not
 * opened for a year.
 */
export const SharedPackage = model.define("shared_package", {
  id: model.id({ prefix: "shpkg" }).primaryKey(),
  code: model.text().unique(),
  fingerprint: model.text().unique(),
  builder: model.enum([...BUILDERS]).default("cctv"),
  request: model.json(),
  total_at_share: model.number(),
  lines_at_share: model.json(),
  last_viewed_at: model.dateTime().nullable(),
});
