import { redirect } from "next/navigation";
import { CustomersList } from "../../../components/customers/customers-list.tsx";
import { ErrorState } from "../../../components/screen-state.tsx";
import { CUSTOMERS } from "../../../lib/messages.ts";
import { readStaff } from "../../../lib/staff.ts";
import { SessionEnded } from "../../../components/session-ended.tsx";

export const metadata = { title: CUSTOMERS.title };
export const dynamic = "force-dynamic";

/**
 * Customers (issue 422). The rights only choose what is drawn: the API answers for the role, and
 * stops a role without `customers.export` after the first 200 rows.
 */
export default async function CustomersPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  if (staff.kind === "down") return null;
  const has = new Set(staff.permissions.permissions);
  if (!has.has("customers.view")) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return <CustomersList limited={!has.has("customers.export")} />;
}
