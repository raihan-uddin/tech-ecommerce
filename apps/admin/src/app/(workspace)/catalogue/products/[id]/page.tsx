import { redirect } from "next/navigation";
import { ProductScreen } from "../../../../../components/product/product-screen.tsx";
import { isProductId } from "../../../../../lib/admin-api.ts";
import { PRODUCT, SIGN_IN_ERRORS } from "../../../../../lib/messages.ts";
import { priceRights } from "../../../../../lib/price.ts";
import { readStaff } from "../../../../../lib/staff.ts";
import { SessionEnded } from "../../../../../components/session-ended.tsx";

export const metadata = { title: PRODUCT.pageTitle };
export const dynamic = "force-dynamic";

/**
 * The product screen (issue 2313). The rights only choose what is drawn: a role without them sees
 * the product read-only, and the API refuses a save it does not allow either way.
 */
export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  if (staff.kind === "down") {
    return (
      <main>
        <p role="alert" className="text-body text-fg-primary">
          {SIGN_IN_ERRORS.unavailable}
        </p>
      </main>
    );
  }
  const has = new Set(staff.permissions.permissions);
  return (
    <ProductScreen
      id={isProductId(id) ? id : null}
      rights={{
        // The route table: name and description are content; everything else needs catalogue.edit.
        text: has.has("catalogue.edit") || has.has("catalogue.edit_content"),
        edit: has.has("catalogue.edit"),
        price: priceRights(has),
        stockView: has.has("stock.view"),
        stockEdit: has.has("stock.edit"),
        audit: has.has("audit.view"),
        noindex:
          has.has("catalogue.edit") ||
          (has.has("catalogue.edit_content") && has.has("content.publish")),
        owner: staff.permissions.role === "owner",
      }}
      storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""}
    />
  );
}
