import { redirect } from "next/navigation";
import { AppsScreen } from "../../../components/apps/apps-screen.tsx";
import { SessionEnded } from "../../../components/session-ended.tsx";
import { appCards } from "../../../lib/apps.ts";
import { readAdmin } from "../../../lib/home-data.ts";
import { APPS } from "../../../lib/messages.ts";
import { oldAdminPage } from "../../../lib/nav.ts";
import { readStaff } from "../../../lib/staff.ts";

export const metadata = { title: APPS.title };
export const dynamic = "force-dynamic";

/**
 * Apps & integrations (issue 576): read on the server from the routes the role may read, and
 * only the cards (name, group, state, last test day) reach the browser: no key, masked or not,
 * and no other field value. Keys are set and changed in the old admin, which each card links to.
 */
export default async function AppsPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  if (staff.kind === "down") return null;
  const has = new Set(staff.permissions.permissions);
  const connectors = has.has("integrations.keys.view_status");
  const seo = has.has("content.view");
  const [integrations, indexnow, feeds] = await Promise.all([
    connectors ? readAdmin<{ integrations?: unknown }>("/admin/integrations") : null,
    seo ? readAdmin<{ enabled?: unknown }>("/admin/seo/indexnow") : null,
    seo ? readAdmin<{ available?: unknown }>("/admin/seo/feeds") : null,
  ]);
  const host = process.env.TN_ADMIN_STORE_HOST ?? "";
  return (
    <AppsScreen
      cards={appCards({ integrations, indexnow, feeds })}
      links={{
        "/settings/business": oldAdminPage(host, "/settings/business"),
        "/seo": oldAdminPage(host, "/seo"),
      }}
      allowed={connectors || seo}
      failed={(connectors && !integrations) || (seo && !indexnow && !feeds)}
    />
  );
}
