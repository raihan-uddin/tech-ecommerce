import type { ReactNode } from "react";
import { Shell } from "../../components/shell.tsx";
import { SIGN_IN_ERRORS } from "../../lib/messages.ts";
import { cmsOn } from "../../lib/nav.ts";
import { readStaff } from "../../lib/staff.ts";
import { redirect } from "next/navigation";
import { SessionEnded } from "../../components/session-ended.tsx";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({ children }: { children: ReactNode }) {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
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
    <Shell
      hidden={staff.permissions.hidden_menu}
      permissions={staff.permissions.permissions}
      role={staff.permissions.role}
      storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""}
      // Read on each request (this layout is dynamic), so a profile change needs a restart only.
      cms={cmsOn(process.env.COMPOSE_PROFILES)}
      mark={process.env.TN_ADMIN_MARK ?? ""}
    >
      {children}
    </Shell>
  );
}
