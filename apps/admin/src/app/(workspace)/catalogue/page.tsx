import { AddProductLink } from "../../../components/product/add-product-link.tsx";
import { ModulePage } from "../../../components/module-page.tsx";
import { readStaff } from "../../../lib/staff.ts";

export const metadata = { title: "Catalogue" };
export const dynamic = "force-dynamic";

export default async function CataloguePage() {
  const staff = await readStaff();
  return (
    <>
      <ModulePage title={metadata.title} />
      {/* Until the products list (issue 382) has its header, "Add product" stands here. */}
      {staff.kind === "ok" ? (
        <div className="mt-4">
          <AddProductLink permissions={staff.permissions.permissions} />
        </div>
      ) : null}
    </>
  );
}
