import { redirect } from "next/navigation";
import { NewProductForm } from "../../../../../components/product/new-product-form.tsx";
import { ErrorState } from "../../../../../components/screen-state.tsx";
import { NEW_PRODUCT } from "../../../../../lib/messages.ts";
import { canCreateProducts } from "../../../../../lib/new-product.ts";
import { readStaff } from "../../../../../lib/staff.ts";
import { SessionEnded } from "../../../../../components/session-ended.tsx";

export const metadata = { title: NEW_PRODUCT.pageTitle };
export const dynamic = "force-dynamic";

/**
 * Add a new product (issue 2318). A role that may not create one sees the refusal instead of the
 * form; the API refuses the create for it either way.
 */
export default async function NewProductPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  if (!canCreateProducts(staff.permissions.permissions)) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return <NewProductForm />;
}
