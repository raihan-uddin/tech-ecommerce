import { redirect } from "next/navigation";
import { CouponEditor } from "../../../../../components/promotions/coupon-editor.tsx";
import { ErrorState } from "../../../../../components/screen-state.tsx";
import { PROMOTIONS } from "../../../../../lib/messages.ts";
import { promotionRights } from "../../../../../lib/promotions.ts";
import { readStaff } from "../../../../../lib/staff.ts";
import { SessionEnded } from "../../../../../components/session-ended.tsx";

export const metadata = { title: PROMOTIONS.coupon.newTitle };
export const dynamic = "force-dynamic";

/** A new coupon (issue 2391): promotions are Owner only on the API (rbac route table). */
export default async function NewCouponPage() {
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
  return <CouponEditor id={null} />;
}
