import { redirect } from "next/navigation";
import { PermissionCount } from "../../components/permission-count.tsx";
import { SignOut } from "../../components/sign-out.tsx";
import { SIGN_IN_ERRORS } from "../../lib/messages.ts";
import { readStaff } from "../../lib/staff.ts";

export const metadata = { title: "Home" };
export const dynamic = "force-dynamic";

export default async function HomePage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") redirect("/api/session/clear");
  if (staff.kind === "down") {
    return (
      <main className="flex flex-col justify-center">
        <p role="alert" className="text-body text-fg-primary">
          {SIGN_IN_ERRORS.unavailable}
        </p>
      </main>
    );
  }
  return (
    <main className="flex flex-col gap-6">
      <h1 className="text-h1 text-fg-primary">Signed in</h1>
      <p className="text-body text-fg-primary">
        Role <strong>{staff.permissions.role}</strong>
      </p>
      <PermissionCount />
      <SignOut />
    </main>
  );
}
