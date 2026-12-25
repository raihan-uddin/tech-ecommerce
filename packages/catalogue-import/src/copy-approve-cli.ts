// Take the draft copy staff approved into the files the importers read (#76, #77).
//   pnpm --filter @technova/catalogue-import run copy-approve --client <id> [--dry-run] [--replace] [--page-content-only]
// Reads clients/<id>/import/copy-drafts.csv. Rows with status "approved", an approval date and the
// approver's staff role (never a name or initials) go to copy.csv (description, key specs, features) and to
// page-content.json (best_for, cons, in_box, summary_bn; the file import-page-content takes).
// A row that fails the draft checks or repeats another shop's text is refused; a product already
// approved with other text is kept unless --replace. No database, no ERP, no network.
// Exit code 1 when a row was refused or held (the other rows are still written).
import { parseArgs } from "node:util";
import { approveCopy } from "./copy-approve.ts";

async function main() {
  const { values } = parseArgs({
    options: {
      client: { type: "string", default: process.env.CLIENT },
      "dry-run": { type: "boolean", default: false },
      replace: { type: "boolean", default: false },
      "page-content-only": { type: "boolean", default: false },
      // Another clients/ folder than the repo's (the tests run on a copy of their fixture).
      "clients-dir": { type: "string" },
    },
  });
  if (!values.client) throw new Error("Pass --client <id>");
  const { lines, ok } = await approveCopy({
    client: values.client,
    clientsDir: values["clients-dir"],
    dryRun: values["dry-run"],
    replace: values.replace,
    pageContentOnly: values["page-content-only"],
  });
  for (const line of lines) console.log(line);
  if (!ok) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
