import { redirect } from "next/navigation";
import { CategoriesScreen } from "../../../../components/categories/categories-screen.tsx";
import { ErrorState } from "../../../../components/screen-state.tsx";
import { SessionEnded } from "../../../../components/session-ended.tsx";
import { categoryRights } from "../../../../lib/categories.ts";
import { CATEGORIES } from "../../../../lib/messages.ts";
import { readStaff } from "../../../../lib/staff.ts";

export const metadata = { title: CATEGORIES.title };
export const dynamic = "force-dynamic";

/**
 * Catalogue → Categories & filters (issue 391). The rights only choose what is drawn: reading
 * needs `catalogue.view`, and the API answers for every change itself.
 */
export default async function CategoriesPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  const permissions = staff.permissions.permissions;
  if (!permissions.includes("catalogue.view")) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return (
    <CategoriesScreen
      rights={categoryRights(permissions)}
      storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""}
    />
  );
}
