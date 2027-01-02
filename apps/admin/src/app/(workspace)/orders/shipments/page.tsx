import { redirect } from "next/navigation";
import { ErrorState } from "../../../../components/screen-state.tsx";
import { SessionEnded } from "../../../../components/session-ended.tsx";
import { ShipmentsScreen } from "../../../../components/shipments/shipments-screen.tsx";
import { SHIPMENTS } from "../../../../lib/messages.ts";
import { readStaff } from "../../../../lib/staff.ts";

export const metadata = { title: SHIPMENTS.title };
export const dynamic = "force-dynamic";

/** Orders → Shipments (issue 581, B14 176:2543). Read only; the API answers for the role itself. */
export default async function ShipmentsPage() {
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
    <ShipmentsScreen permissions={permissions} storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""} />
  );
}
