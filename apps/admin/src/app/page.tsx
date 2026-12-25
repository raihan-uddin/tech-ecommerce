import { redirect } from "next/navigation";
import { PermissionCount } from "../components/permission-count.tsx";
import { SignOut } from "../components/sign-out.tsx";
import { SIGN_IN_ERRORS } from "../lib/messages.ts";
import { readStaff } from "../lib/staff.ts";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") redirect("/api/session/clear");
  if (staff.kind === "down") {
    return (
      <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col justify-center px-4">
        <p role="alert" className="text-body text-fg-primary">
          {SIGN_IN_ERRORS.unavailable}
        </p>
      </main>
    );
  }
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-3xl flex-col gap-6 px-4 py-10">
      <h1 className="text-h1 text-fg-primary">Signed in</h1>
      <p className="text-body text-fg-primary">
        Role <strong>{staff.permissions.role}</strong>
      </p>
      <PermissionCount />
      <SignOut />
    </main>
  );
}
