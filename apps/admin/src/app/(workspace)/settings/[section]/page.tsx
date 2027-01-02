import { notFound, redirect } from "next/navigation";
import { ErrorState } from "../../../../components/screen-state.tsx";
import { SessionEnded } from "../../../../components/session-ended.tsx";
import { SettingsScreen } from "../../../../components/settings/settings-screen.tsx";
import { SETTINGS } from "../../../../lib/messages.ts";
import { SECTIONS, visibleSections, type SectionId } from "../../../../lib/settings.ts";
import { readStaff } from "../../../../lib/staff.ts";

export const metadata = { title: SETTINGS.title };
export const dynamic = "force-dynamic";

/**
 * Settings (issues 469, 472, 478): one section built here (`/settings/store`), beside the list of
 * the sections this role sees; the others link to the old admin. Each section has its own address,
 * so leaving one with unsaved changes asks first. The rights only choose what is drawn: the API
 * refuses what a role may not read or save.
 */
export default async function SettingsSectionPage({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  if (!SECTIONS.some((s) => s.id === section)) notFound();
  const staff = await readStaff();
  if (staff.kind === "anonymous") redirect("/login");
  if (staff.kind === "gone") return <SessionEnded />;
  // The layout says the API is down.
  if (staff.kind === "down") return null;
  const has = new Set(staff.permissions.permissions);
  const visible = visibleSections(has, staff.permissions.hidden_menu);
  if (!visible.some((s) => s.id === section)) {
    return (
      <main>
        <ErrorState state="forbidden" />
      </main>
    );
  }
  return (
    <SettingsScreen
      sections={visible.map((s) => s.key)}
      section={section as SectionId}
      storeHost={process.env.TN_ADMIN_STORE_HOST ?? ""}
      rights={{ storeEdit: has.has("settings.edit"), builderEdit: has.has("builder.edit") }}
    />
  );
}
