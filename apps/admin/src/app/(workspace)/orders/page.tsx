import { redirect } from "next/navigation";
import { OrdersScreen } from "../../../components/orders/orders-screen.tsx";
import { ErrorState } from "../../../components/screen-state.tsx";
import { ORDERS } from "../../../lib/messages.ts";
import { readStaff } from "../../../lib/staff.ts";
import { SessionEnded } from "../../../components/session-ended.tsx";

export const metadata = { title: ORDERS.title };
export const dynamic = "force-dynamic";

/**
 * Orders (issue 2360, B05 149:2125). Read only: the steps that change an order open the old admin.
 * The rights only choose what is drawn; the queue, the order and its history each answer for the
 * role itself.
 */
export default async function OrdersPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  const permissions = staff.permissions.permissions;
  if (!permissions.includes("orders.view")) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return (
    <OrdersScreen permissions={permissions} storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""} />
  );
}
