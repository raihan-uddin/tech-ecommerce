import { redirect } from "next/navigation";
import { SessionEnded } from "../../../components/session-ended.tsx";
import { SettingsScreen } from "../../../components/settings/settings-screen.tsx";
import { SETTINGS } from "../../../lib/messages.ts";
import { firstSection, visibleSections } from "../../../lib/settings.ts";
import { readStaff } from "../../../lib/staff.ts";

export const metadata = { title: SETTINGS.title };
export const dynamic = "force-dynamic";

/**
 * Settings (issues 469, 472, 478): opens the first section built here that this role sees. A role
 * with none sees only the list of old-admin pages it may open.
 */
export default async function SettingsPage() {
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  const has = new Set(staff.permissions.permissions);
  const visible = visibleSections(has, staff.permissions.hidden_menu);
  const first = firstSection(visible);
  if (first) redirect(`/settings/${first}`);
  return (
    <SettingsScreen
      sections={visible.map((s) => s.key)}
      section={null}
      storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""}
      rights={{ storeEdit: false, builderEdit: false }}
    />
  );
}
