import { redirect } from "next/navigation";
import { PromotionsScreen } from "../../../components/promotions/promotions-screen.tsx";
import { ErrorState } from "../../../components/screen-state.tsx";
import { PROMOTIONS } from "../../../lib/messages.ts";
import { promotionRights } from "../../../lib/promotions.ts";
import { readStaff } from "../../../lib/staff.ts";
import { SessionEnded } from "../../../components/session-ended.tsx";

export const metadata = { title: PROMOTIONS.title };
export const dynamic = "force-dynamic";

/**
 * Promotions (issue 2391). The rights only choose what is drawn: campaigns and flash deals need
 * prices.view (prices.edit to change them), coupons are the Owner's; the API refuses the rest.
 */
export default async function PromotionsPage() {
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
  return <PromotionsScreen rights={rights} storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""} />;
}
