import { redirect } from "next/navigation";
import { BrandsList } from "../../../../components/brands/brands-list.tsx";
import { ErrorState } from "../../../../components/screen-state.tsx";
import { SessionEnded } from "../../../../components/session-ended.tsx";
import { brandRights } from "../../../../lib/brands.ts";
import { BRANDS } from "../../../../lib/messages.ts";
import { readStaff } from "../../../../lib/staff.ts";

export const metadata = { title: BRANDS.title };
export const dynamic = "force-dynamic";

/** Brands (issue 394). The rights only choose what is drawn: the API answers for the role. */
export default async function BrandsPage() {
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
  return <BrandsList canEdit={brandRights(has).edit} />;
}
