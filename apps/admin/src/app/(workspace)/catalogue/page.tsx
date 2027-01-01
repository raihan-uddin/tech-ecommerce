import { redirect } from "next/navigation";
import { ProductsList } from "../../../components/products/products-list.tsx";
import { ErrorState } from "../../../components/screen-state.tsx";
import { PRODUCTS } from "../../../lib/messages.ts";
import { readStaff } from "../../../lib/staff.ts";
import { SessionEnded } from "../../../components/session-ended.tsx";

export const metadata = { title: PRODUCTS.title };
export const dynamic = "force-dynamic";

/**
 * Catalogue → Products (issue 382). The rights only choose what is drawn: the overview answers
 * for the role itself and leaves out prices and stock it may not see.
 */
export default async function CataloguePage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  const has = new Set(staff.permissions.permissions);
  if (!has.has("catalogue.view")) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return (
    <ProductsList
      canSeeStock={has.has("stock.view")}
      canSeePrices={has.has("prices.view")}
      permissions={staff.permissions.permissions}
    />
  );
}
