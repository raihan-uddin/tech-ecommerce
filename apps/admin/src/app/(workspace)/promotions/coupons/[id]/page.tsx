import { notFound, redirect } from "next/navigation";
import { CouponEditor } from "../../../../../components/promotions/coupon-editor.tsx";
import { ErrorState } from "../../../../../components/screen-state.tsx";
import { isPromotionId } from "../../../../../lib/admin-api.ts";
import { PROMOTIONS } from "../../../../../lib/messages.ts";
import { promotionRights } from "../../../../../lib/promotions.ts";
import { readStaff } from "../../../../../lib/staff.ts";
import { SessionEnded } from "../../../../../components/session-ended.tsx";

export const metadata = { title: PROMOTIONS.tabs.coupons };
export const dynamic = "force-dynamic";

/** A saved coupon (issue 2391): Owner only, as on the API. */
export default async function CouponPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isPromotionId(id)) notFound();
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  if (staff.kind === "down") return null;
  if (!promotionRights(staff.permissions).owner) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return <CouponEditor id={id} />;
}
