import { redirect } from "next/navigation";
import { PricesScreen } from "../../../../components/prices/prices-screen.tsx";
import { ErrorState } from "../../../../components/screen-state.tsx";
import { PRICES } from "../../../../lib/messages.ts";
import { readStaff } from "../../../../lib/staff.ts";

export const metadata = { title: PRICES.title };
export const dynamic = "force-dynamic";

/**
 * Catalogue → Prices (issue 2319). The rights only choose what is drawn: the API refuses a save a
 * role may not make, and sends the cost only to roles with `cost.view`.
 */
export default async function PricesPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") redirect("/api/session/clear");
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  const has = new Set(staff.permissions.permissions);
  if (!has.has("prices.view") || !has.has("catalogue.view")) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return (
    // The route table: the shop price needs both rights. Call for price needs prices.edit, but
    // switching it off needs a price in the same row, so both go together here.
    <PricesScreen canEdit={has.has("catalogue.edit") && has.has("prices.edit")} />
  );
}
