import { IconPlus } from "@technova/ui/icons";
import { redirect } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { FindProductButton, RefreshButton } from "../../components/home/home-actions.tsx";
import {
  ActivitySection,
  AttentionSection,
  CatalogueSection,
  HealthSection,
  readOverview,
  TodaySection,
} from "../../components/home/home-sections.tsx";
import { CardSkeleton, TilesSkeleton } from "../../components/home/home-ui.tsx";
import { PermissionCount } from "../../components/permission-count.tsx";
import { pillClass } from "../../components/ui/classes.ts";
import { PageHeader } from "../../components/ui/page-header.tsx";
import { dayLine, greeting, homeRights } from "../../lib/home.ts";
import { HOME } from "../../lib/messages.ts";
import { canCreateProducts } from "../../lib/new-product.ts";
import { readStaff } from "../../lib/staff.ts";

export const metadata = { title: HOME.title };
export const dynamic = "force-dynamic";

/** Kinds of waiting work Home's "Needs attention" can count (lib/home.ts attentionRows). */
const ATTENTION = [
  "orders.view",
  "settings.view",
  "reviews.moderate",
  "demand.view",
  "stock.view",
  "catalogue.view",
];

/**
 * Home, B01 Command Center (issue 2360, slice 5): the day's orders, what needs attention, the
 * catalogue's gaps, recent activity and the shop's health, each from an existing Admin API route.
 * A section shows only for a role with the right it reads with; the API still refuses the rest.
 * Each section streams in on its own, with a placeholder until then.
 */
export default async function HomePage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") redirect("/api/session/clear");
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  const { role, hidden_menu } = staff.permissions;
  const permissions = homeRights(staff.permissions.permissions, hidden_menu);
  const rights = new Set(permissions);
  const has = (key: string) => rights.has(key);
  const host = process.env.TN_ADMIN_STORE_HOST ?? "";
  const now = new Date();
  // One overview read serves Catalogue health and the product checks row.
  const overview = has("catalogue.view") ? readOverview() : null;
  const today = has("orders.view") || has("payments.mark_paid");

  return (
    <main className="flex flex-col gap-4.5">
      <PageHeader
        title={greeting(now)}
        meta={HOME.meta(dayLine(now), role)}
        actions={
          <>
            <RefreshButton />
            {has("catalogue.view") ? <FindProductButton /> : null}
            {has("catalogue.view") && has("prices.view") && has("prices.edit") ? (
              <a href="/catalogue/prices" className={pillClass("secondary")}>
                {HOME.actions.prices}
              </a>
            ) : null}
            {canCreateProducts(permissions) ? (
              <a href="/catalogue/products/new" className={pillClass("primary")}>
                <IconPlus size={16} aria-hidden />
                {HOME.actions.add}
              </a>
            ) : null}
          </>
        }
      />
      {today ? (
        <Suspense fallback={<TilesSkeleton count={4} />}>
          <TodaySection has={has} host={host} />
        </Suspense>
      ) : null}
      <Pair
        left={
          ATTENTION.some(has) ? (
            <Suspense fallback={<CardSkeleton title={HOME.attention.title} rows={4} />}>
              <AttentionSection has={has} host={host} overview={overview} />
            </Suspense>
          ) : null
        }
        right={
          overview ? (
            <Suspense fallback={<CardSkeleton title={HOME.catalogue.title} rows={6} />}>
              <CatalogueSection host={host} overview={overview} />
            </Suspense>
          ) : null
        }
      />
      <Pair
        left={
          has("audit.view") ? (
            <Suspense fallback={<CardSkeleton title={HOME.activity.title} rows={5} />}>
              <ActivitySection host={host} />
            </Suspense>
          ) : null
        }
        right={
          has("settings.view") ? (
            <Suspense fallback={<CardSkeleton title={HOME.health.title} rows={6} />}>
              <HealthSection host={host} />
            </Suspense>
          ) : null
        }
      />
      <PermissionCount />
    </main>
  );
}

/** B01's rows: a wide card and a 400 px one beside it from lg; stacked below. */
function Pair({ left, right }: { left: ReactNode; right: ReactNode }) {
  if (!left && !right) return null;
  if (!left || !right) return <div className="grid">{left ?? right}</div>;
  return (
    <div className="grid items-stretch gap-4 lg:grid-cols-[minmax(0,1fr)_--spacing(100)]">
      {left}
      {right}
    </div>
  );
}
