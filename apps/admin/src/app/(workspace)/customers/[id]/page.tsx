import { redirect } from "next/navigation";
import { CustomerScreen } from "../../../../components/customers/customer-screen.tsx";
import { ErrorState } from "../../../../components/screen-state.tsx";
import { isCustomerId } from "../../../../lib/admin-api.ts";
import { CUSTOMER } from "../../../../lib/messages.ts";
import { readStaff } from "../../../../lib/staff.ts";
import { SessionEnded } from "../../../../components/session-ended.tsx";

export const metadata = { title: CUSTOMER.pageTitle };
export const dynamic = "force-dynamic";

/**
 * One customer (issue 422), read only. The rights only choose which cards ask their route: the
 * API refuses what the role may not read either way.
 */
export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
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
  return (
    <CustomerScreen
      id={isCustomerId(id) ? id : null}
      rights={{
        orders: has.has("orders.view"),
        demand: has.has("demand.view"),
        audit: has.has("audit.view"),
        owner: staff.permissions.role === "owner",
      }}
      storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""}
    />
  );
}
