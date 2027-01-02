import { redirect } from "next/navigation";
import { NewBrandScreen } from "../../../../../components/brands/brand-screen.tsx";
import { ErrorState } from "../../../../../components/screen-state.tsx";
import { SessionEnded } from "../../../../../components/session-ended.tsx";
import { brandRights } from "../../../../../lib/brands.ts";
import { BRANDS } from "../../../../../lib/messages.ts";
import { readStaff } from "../../../../../lib/staff.ts";

export const metadata = { title: BRANDS.add };
export const dynamic = "force-dynamic";

/** Add a brand (issue 394). The API refuses the create for a role without `catalogue.edit`. */
export default async function NewBrandPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  if (!brandRights(new Set(staff.permissions.permissions)).edit) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return <NewBrandScreen />;
}
