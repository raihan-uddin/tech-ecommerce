import { redirect } from "next/navigation";
import { SalesReportScreen } from "../../../components/insights/sales-report.tsx";
import { ErrorState } from "../../../components/screen-state.tsx";
import { SessionEnded } from "../../../components/session-ended.tsx";
import { INSIGHTS } from "../../../lib/messages.ts";
import { readStaff } from "../../../lib/staff.ts";

export const metadata = { title: INSIGHTS.title };
export const dynamic = "force-dynamic";

/**
 * Insights (issue 452): the sales report, for a role with `reports.view` (Owner, Manager and Accounts by
 * default). The right only chooses what is drawn: the API refuses every other role.
 */
export default async function InsightsPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  if (staff.kind === "down") return null;
  if (!staff.permissions.permissions.includes("reports.view")) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return <SalesReportScreen />;
}
