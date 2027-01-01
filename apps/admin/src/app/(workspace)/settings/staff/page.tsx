import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ErrorState } from "../../../../components/screen-state.tsx";
import { SessionEnded } from "../../../../components/session-ended.tsx";
import { StaffScreen } from "../../../../components/staff/staff-screen.tsx";
import { STAFF_ROLES } from "../../../../lib/messages.ts";
import { SESSION_COOKIE } from "../../../../lib/session-cookie.ts";
import { readStaff } from "../../../../lib/staff.ts";
import { mayOpen } from "../../../../lib/staff-roles.ts";
import { readClaims } from "../../../../lib/token.ts";

export const metadata = { title: STAFF_ROLES.title };
export const dynamic = "force-dynamic";

/**
 * Settings → Staff. The rights only choose what is drawn: the list and invites need `staff.manage`
 * or `staff.invite_limited`, a role change or switching an account off `staff.manage` (the Owner),
 * and the API answers for each.
 */
export default async function StaffPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  if (staff.kind === "down") return null;
  const permissions = staff.permissions.permissions;
  if (!mayOpen(permissions)) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  // Only to mark "You" and leave out your own Switch off; the server refuses that too.
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const myId = (token && readClaims(token)?.actor_id) || null;
  return (
    <StaffScreen
      permissions={permissions}
      myId={myId}
      storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""}
    />
  );
}
