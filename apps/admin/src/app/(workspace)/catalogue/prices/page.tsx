import { redirect } from "next/navigation";
import { PricesScreen } from "../../../../components/prices/prices-screen.tsx";
import { ErrorState } from "../../../../components/screen-state.tsx";
import { PRICE_TABLE } from "../../../../lib/messages.ts";
import { priceRights } from "../../../../lib/price.ts";
import { readStaff } from "../../../../lib/staff.ts";
import { SessionEnded } from "../../../../components/session-ended.tsx";

export const metadata = { title: PRICE_TABLE.title };
export const dynamic = "force-dynamic";

/**
 * Catalogue → Prices (issue 2319). The rights only choose what is drawn: the API refuses a save a
 * role may not make, and sends the cost only to roles with `cost.view`.
 */
export default async function PricesPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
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
    // The shop price needs prices.edit + catalogue.edit (lib/price.ts). Call for price needs only
    // prices.edit, but switching it off needs a price in the same row, so both go together here.
    // Stock columns with `stock.view`; where a number can be changed the API says per location.
    <PricesScreen
      canEdit={priceRights(has).shop}
      owner={staff.permissions.role === "owner"}
      stockView={has.has("stock.view")}
    />
  );
}
