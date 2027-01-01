import { cx } from "@technova/ui";
import { OLD_ADMIN, SETTINGS } from "../../lib/messages.ts";
import { oldAdminPage } from "../../lib/nav.ts";
import { SECTIONS, type SectionId } from "../../lib/settings.ts";
import { cardClass } from "../ui/classes.ts";
import { EmptyCard, PageHeader } from "../ui/index.ts";
import { InstallationPrices } from "./installation-prices.tsx";
import { StoreDetails } from "./store-details.tsx";

export type SettingsRights = { storeEdit: boolean; builderEdit: boolean };

const itemClass =
  "flex flex-col gap-0.5 rounded-2xl px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

/**
 * Settings (issues 469, 472, 478, B · Modern 142:2): the sections this role sees on the left, the
 * chosen one on the right. A section not built here yet opens its old-admin page in a new tab.
 */
export function SettingsScreen({
  sections,
  section,
  storeHost,
  rights,
}: {
  /** The keys of the sections this role sees, in order. */
  sections: readonly string[];
  section: SectionId | null;
  storeHost: string;
  rights: SettingsRights;
}) {
  const shown = SECTIONS.filter((s) => sections.includes(s.key));
  return (
    <main className="flex flex-col gap-4">
      <PageHeader title={SETTINGS.title} meta={SETTINGS.intro} />
      {shown.length === 0 ? (
        <EmptyCard title={SETTINGS.title} description={SETTINGS.noSections} />
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <nav aria-label={SETTINGS.listLabel} className={cx(cardClass, "gap-1 p-2 md:p-2")}>
            <ul className="flex flex-col gap-1">
              {shown.map((s) => {
                const text = (
                  <>
                    <span className="text-body-sm font-semibold">
                      {s.label}
                      {s.old ? (
                        <span aria-hidden className="ml-1 text-fg-muted">
                          ↗
                        </span>
                      ) : null}
                    </span>
                    <span className="text-caption text-fg-muted">{s.description}</span>
                  </>
                );
                if (s.id) {
                  const current = s.id === section;
                  return (
                    <li key={s.key}>
                      <a
                        href={`/settings/${s.id}`}
                        aria-current={current ? "page" : undefined}
                        className={cx(
                          itemClass,
                          current
                            ? "bg-brand-primary-soft text-brand-primary-text"
                            : "text-fg-primary hover:bg-surface-page",
                        )}
                      >
                        {text}
                      </a>
                    </li>
                  );
                }
                const href = oldAdminPage(storeHost, s.old);
                return (
                  <li key={s.key}>
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        title={OLD_ADMIN.railNote}
                        className={cx(itemClass, "text-fg-primary hover:bg-surface-page")}
                      >
                        {text}
                        <span className="sr-only">{OLD_ADMIN.srNote}</span>
                      </a>
                    ) : (
                      <div className={cx(itemClass, "text-fg-secondary")}>{text}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="flex min-w-0 flex-col gap-4">
            {section === "store" ? <StoreDetails canEdit={rights.storeEdit} /> : null}
            {section === "installation" ? (
              <InstallationPrices canEdit={rights.builderEdit} />
            ) : null}
          </div>
        </div>
      )}
    </main>
  );
}
