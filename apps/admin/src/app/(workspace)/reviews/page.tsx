import { redirect } from "next/navigation";
import { ReviewsScreen } from "../../../components/reviews/reviews-screen.tsx";
import { ErrorState } from "../../../components/screen-state.tsx";
import { SessionEnded } from "../../../components/session-ended.tsx";
import { REVIEWS } from "../../../lib/messages.ts";
import { reviewRights } from "../../../lib/reviews.ts";
import { readStaff } from "../../../lib/staff.ts";

export const metadata = { title: REVIEWS.title };
export const dynamic = "force-dynamic";

/**
 * Reviews & Q&A (issue 427). The rights only choose what is drawn: every route answers for the
 * role itself (`reviews.moderate`; Delete also `content.publish`, the block list `customers.view`).
 */
export default async function ReviewsPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  if (staff.kind === "down") return null;
  const permissions = staff.permissions.permissions;
  if (!permissions.includes("reviews.moderate")) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return (
    <ReviewsScreen
      rights={reviewRights(permissions)}
      storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""}
    />
  );
}
