import { redirect } from "next/navigation";
import { ErrorState } from "../../../../../components/screen-state.tsx";
import { SessionEnded } from "../../../../../components/session-ended.tsx";
import { PerformanceScreen } from "../../../../../components/shipments/performance-screen.tsx";
import { SHIPMENTS } from "../../../../../lib/messages.ts";
import { readStaff } from "../../../../../lib/staff.ts";

export const metadata = { title: SHIPMENTS.performance.title };
export const dynamic = "force-dynamic";

/** Orders → Shipments → Courier performance (issue 581, B14 176:2543). */
export default async function PerformancePage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  if (!staff.permissions.permissions.includes("orders.view")) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return <PerformanceScreen />;
}
