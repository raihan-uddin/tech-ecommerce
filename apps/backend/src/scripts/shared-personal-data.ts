import type { ExecArgs } from "@medusajs/framework/types";
import { listKeptForOthers, personalDataCustomer } from "../lib/personal-data";

/**
 * `medusa exec ./src/scripts/shared-personal-data.ts <customer id>` (issue 2010)
 *
 * Lists the guest entries that an erase of this customer leaves, because another customer or
 * order has the same email or mobile: kind, id, date and a number or type, never what somebody wrote or their
 * details. Only lists. It writes to the terminal and not to the log, because the list stays with
 * whoever runs it. Steps: docs/runbooks/personal-data-requests.md, section 3.
 */
export default async function listSharedPersonalData({ container, args }: ExecArgs) {
  const [id] = args;
  if (!id) throw new Error("Give the customer's id (cus_…), from the address of their page");
  const entries = await listKeptForOthers(container, await personalDataCustomer(container, id));
  const lines = entries.map(
    (e) => `${e.kind}  ${e.id}  ${new Date(e.created_at).toISOString()}  ${e.label}`,
  );
  lines.push(`${entries.length} entries stay after an erase of ${id}. Nothing was changed.`);
  process.stdout.write(lines.join("\n") + "\n");
}
