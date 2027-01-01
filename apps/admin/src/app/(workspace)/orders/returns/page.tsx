import { redirect } from "next/navigation";
import { ReturnsBoard } from "../../../../components/returns/returns-board.tsx";
import { ErrorState } from "../../../../components/screen-state.tsx";
import { SessionEnded } from "../../../../components/session-ended.tsx";
import { RETURNS } from "../../../../lib/messages.ts";
import { readStaff } from "../../../../lib/staff.ts";

export const metadata = { title: RETURNS.title };
export const dynamic = "force-dynamic";

/**
 * Returns & warranty (issues 437, 440: A14 145:2215), first slice. The rights only choose what is
 * drawn; each read and write answers for the role itself.
 */
export default async function ReturnsPage() {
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
    <ReturnsBoard permissions={permissions} storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""} />
  );
}
