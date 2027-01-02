import { redirect } from "next/navigation";
import { BrandScreen } from "../../../../../components/brands/brand-screen.tsx";
import { ErrorState } from "../../../../../components/screen-state.tsx";
import { SessionEnded } from "../../../../../components/session-ended.tsx";
import { isBrandId } from "../../../../../lib/admin-api.ts";
import { brandRights } from "../../../../../lib/brands.ts";
import { BRANDS } from "../../../../../lib/messages.ts";
import { readStaff } from "../../../../../lib/staff.ts";

export const metadata = { title: BRANDS.title };
export const dynamic = "force-dynamic";

/**
 * One brand (issue 394). The rights only choose what is drawn: a role without them sees the brand
 * read-only, and the API refuses a save it does not allow either way.
 */
export default async function BrandPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  const has = new Set(staff.permissions.permissions);
  if (!has.has("catalogue.view")) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return (
    <BrandScreen
      id={isBrandId(id) ? id : null}
      rights={brandRights(has)}
      storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""}
    />
  );
}
