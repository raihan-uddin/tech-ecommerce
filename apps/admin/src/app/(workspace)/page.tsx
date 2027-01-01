import { IconGrid, IconPlus, IconUser } from "@technova/ui/icons";
import { redirect } from "next/navigation";
import { EmptyCard } from "../../components/ui/empty-card.tsx";
import { pillClass } from "../../components/ui/classes.ts";
import { PageHeader } from "../../components/ui/page-header.tsx";
import { HOME, NO_PERMISSIONS } from "../../lib/messages.ts";
import { canCreateProducts } from "../../lib/new-product.ts";
import { readStaff } from "../../lib/staff.ts";

export const metadata = { title: HOME.title };
export const dynamic = "force-dynamic";

/**
 * Home (issue 2360, slice 1): a header and cards that lead to what works today. B01's Command
 * Center is slice 5, once its numbers exist; nothing here is invented.
 */
export default async function HomePage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") redirect("/api/session/clear");
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  const { role, permissions } = staff.permissions;
  const catalogue = permissions.includes("catalogue.view");
  const create = canCreateProducts(permissions);
  return (
    <main className="flex flex-col gap-4.5">
      <PageHeader title={HOME.title} meta={HOME.meta(role)} />
      {permissions.length === 0 ? (
        <EmptyCard icon={<IconUser size={24} />} {...NO_PERMISSIONS} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {catalogue ? (
            <EmptyCard
              icon={<IconGrid size={24} />}
              title={HOME.catalogue.title}
              description={HOME.catalogue.description}
              action={
                <a href="/catalogue" className={pillClass("primary")}>
                  {HOME.catalogue.action}
                </a>
              }
            />
          ) : null}
          {create ? (
            <EmptyCard
              icon={<IconPlus size={24} />}
              title={HOME.newProduct.title}
              description={HOME.newProduct.description}
              action={
                <a href="/catalogue/products/new" className={pillClass("secondary")}>
                  {HOME.newProduct.action}
                </a>
              }
            />
          ) : null}
          <EmptyCard title={HOME.later.title} description={HOME.later.description} />
        </div>
      )}
    </main>
  );
}
