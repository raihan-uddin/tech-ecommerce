import { notFound, redirect } from "next/navigation";
import { CampaignEditor } from "../../../../../components/promotions/campaign-editor.tsx";
import { ErrorState } from "../../../../../components/screen-state.tsx";
import { isPriceListId } from "../../../../../lib/admin-api.ts";
import { PROMOTIONS } from "../../../../../lib/messages.ts";
import { promotionRights } from "../../../../../lib/promotions.ts";
import { readStaff } from "../../../../../lib/staff.ts";
import { SessionEnded } from "../../../../../components/session-ended.tsx";

export const metadata = { title: PROMOTIONS.tabs.campaigns };
export const dynamic = "force-dynamic";

/** A saved sale campaign (issue 2391): read with prices.view, changed with prices.edit. */
export default async function CampaignPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isPriceListId(id)) notFound();
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  if (staff.kind === "down") return null;
  const rights = promotionRights(staff.permissions);
  if (!rights.view) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return <CampaignEditor id={id} rights={rights} />;
}
