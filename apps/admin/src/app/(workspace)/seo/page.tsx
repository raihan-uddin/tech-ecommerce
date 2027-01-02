import { redirect } from "next/navigation";
import { ErrorState } from "../../../components/screen-state.tsx";
import { SeoCenter } from "../../../components/seo/seo-center.tsx";
import { SessionEnded } from "../../../components/session-ended.tsx";
import { SEO_CENTER } from "../../../lib/messages.ts";
import { oldAdminPage } from "../../../lib/nav.ts";
import { seoRights } from "../../../lib/seo-center.ts";
import { readStaff } from "../../../lib/staff.ts";

export const metadata = { title: SEO_CENTER.title };
export const dynamic = "force-dynamic";

/**
 * SEO & growth (issue 587). The rights only choose what is drawn: content.view reads the SEO
 * Center, content.publish shows its buttons, catalogue.view the products without SEO text. The
 * API refuses the rest.
 */
export default async function SeoPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  if (staff.kind === "down") return null;
  const rights = seoRights(staff.permissions.permissions);
  if (!rights.view) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return (
    <SeoCenter
      rights={rights}
      oldAdmin={oldAdminPage(process.env.TN_ADMIN_STORE_HOST ?? "", "/seo")}
    />
  );
}
