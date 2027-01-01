import { redirect } from "next/navigation";
import { CampaignEditor } from "../../../../../components/promotions/campaign-editor.tsx";
import { ErrorState } from "../../../../../components/screen-state.tsx";
import { PROMOTIONS } from "../../../../../lib/messages.ts";
import { promotionRights } from "../../../../../lib/promotions.ts";
import { readStaff } from "../../../../../lib/staff.ts";
import { SessionEnded } from "../../../../../components/session-ended.tsx";

export const metadata = { title: PROMOTIONS.editor.newTitle };
export const dynamic = "force-dynamic";

/** A new sale campaign (issue 2391): prices.edit, as the API's price-list routes. */
export default async function NewCampaignPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  if (staff.kind === "down") return null;
  const rights = promotionRights(staff.permissions);
  if (!rights.edit) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return <CampaignEditor id={null} rights={rights} />;
}
