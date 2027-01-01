import { OLD_ADMIN, SHELL } from "../lib/messages.ts";
import { oldAdminPage, RAIL } from "../lib/nav.ts";
import { EmptyCard, PageHeader, pillClass } from "./ui/index.ts";

/**
 * A rail place with no screen here yet (issue 384). The rail already opens its old-admin page;
 * reached by its address (a bookmark, or no shop host set), it says where the job is done and
 * links there in a new tab. A place the old admin has no page for says it comes later. `site` is
 * the site editor's own address (Payload), which the rail opens instead.
 */
export function ModulePage({ id, site }: { id: string; site?: string | null }) {
  const item = RAIL.find((i) => i.id === id)!;
  const place = item.label;
  const href =
    site !== undefined
      ? site
      : item.old
        ? oldAdminPage(process.env.TN_ADMIN_STORE_HOST ?? "", item.old)
        : null;
  const [title, description, open] =
    site !== undefined
      ? [place, OLD_ADMIN.siteEditor, OLD_ADMIN.openSiteEditor]
      : item.old
        ? [
            OLD_ADMIN.title,
            href ? OLD_ADMIN.note(place) : OLD_ADMIN.noHost(place),
            OLD_ADMIN.open(place),
          ]
        : [OLD_ADMIN.laterTitle, OLD_ADMIN.later(place), ""];
  return (
    <main className="flex flex-col gap-4">
      <PageHeader title={place} />
      <EmptyCard
        title={title}
        description={description}
        action={
          href ? (
            <a href={href} target="_blank" rel="noreferrer" className={pillClass("primary")}>
              {open}
              <span className="sr-only">{SHELL.newTab}</span>
            </a>
          ) : (
            <a href="/" className={pillClass("secondary")}>
              {OLD_ADMIN.back}
            </a>
          )
        }
      />
    </main>
  );
}
