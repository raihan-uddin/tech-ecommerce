import { cx, SectionTitle } from "@technova/ui";
import { IconCalendar, IconChat, IconMail, IconMapPin, IconPhone } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import {
  addressLine,
  ownL10n,
  type BusinessSettings,
  type Weekday,
} from "../../lib/data/settings.ts";
import { hasShowroomInfo, whatsappHref } from "../../lib/home-sections.ts";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const CARD_COLS: Record<number, string> = {
  1: "md:grid-cols-1",
  2: "md:grid-cols-2",
  3: "md:grid-cols-3",
};

export interface ShowroomLabels {
  title: string;
  subtitle: string;
  contactCta: string;
  locationTitle: string;
  directions: string;
  hoursTitle: string;
  closed: string;
  talkTitle: string;
  callPhone: (phone: string) => string;
  whatsappCta: string;
  day: (d: Weekday) => string;
}

/**
 * Visit our showroom (T-01 198:310, #144): up to 3 info cards rendered solely from admin
 * business settings (address + map link, opening hours, direct contact). Never invents ratings,
 * reviews or contact numbers; returns null when business settings have no showroom details.
 */
export function ShowroomSection({
  settings,
  locale,
  contactHref,
  labels,
}: {
  settings: BusinessSettings | null;
  locale: Locale;
  /** Link to /contact when the client has a contact page; omitted otherwise. */
  contactHref?: string | undefined;
  labels: ShowroomLabels;
}) {
  if (!settings || !hasShowroomInfo(settings, locale)) return null;

  const address = addressLine(settings, locale);
  const mapUrl =
    settings.address?.maps_url && /^https?:\/\//i.test(settings.address.maps_url)
      ? settings.address.maps_url
      : undefined;
  const hours = settings.opening_hours ?? [];
  const holidayNote = ownL10n(settings.holiday_note, locale);
  const email = settings.emails?.sales ?? settings.emails?.support ?? settings.emails?.info;
  const waUrl = whatsappHref(settings.whatsapp);
  const hasContact = Boolean(settings.hotline || settings.phones?.length || email || waUrl);

  const cardCount = (address ? 1 : 0) + (hours.length ? 1 : 0) + (hasContact ? 1 : 0);
  if (!cardCount) return null;

  return (
    <section aria-labelledby="home-showroom" className="flex flex-col gap-4">
      <SectionTitle
        id="home-showroom"
        title={labels.title}
        subtitle={labels.subtitle}
        {...(contactHref ? { link: { href: contactHref, label: labels.contactCta } } : {})}
      />
      <div className={cx("grid grid-cols-1 gap-4", CARD_COLS[cardCount] ?? "md:grid-cols-3")}>
        {address ? (
          <article className="flex flex-col justify-between gap-4 rounded-card border border-line-default bg-surface-card p-6">
            <div className="flex flex-col gap-3">
              <span className="flex size-10 items-center justify-center rounded-lg bg-brand-primary-soft text-brand-primary-text">
                <IconMapPin size={20} />
              </span>
              <h3 className="text-h3 text-fg-primary">{labels.locationTitle}</h3>
              <p className="text-body text-fg-secondary">{address}</p>
            </div>
            {mapUrl ? (
              <a
                href={mapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cx(
                  "inline-flex min-h-11 w-fit items-center gap-1.5 rounded-xs text-body font-semibold text-brand-primary-text hover:underline",
                  focus,
                )}
              >
                <IconMapPin size={16} />
                {labels.directions}
              </a>
            ) : null}
          </article>
        ) : null}

        {hours.length ? (
          <article className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-6">
            <span className="flex size-10 items-center justify-center rounded-lg bg-brand-primary-soft text-brand-primary-text">
              <IconCalendar size={20} />
            </span>
            <h3 className="text-h3 text-fg-primary">{labels.hoursTitle}</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-body text-fg-secondary">
              {hours.map((h) => (
                <div key={h.day} className="contents">
                  <dt className="font-medium text-fg-primary">{labels.day(h.day)}</dt>
                  <dd className="text-right tabular-nums">
                    {h.closed ? labels.closed : `${h.open ?? ""}–${h.close ?? ""}`}
                  </dd>
                </div>
              ))}
            </dl>
            {holidayNote ? <p className="text-caption text-fg-muted">{holidayNote}</p> : null}
          </article>
        ) : null}

        {hasContact ? (
          <article className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-6">
            <span className="flex size-10 items-center justify-center rounded-lg bg-brand-primary-soft text-brand-primary-text">
              <IconPhone size={20} />
            </span>
            <h3 className="text-h3 text-fg-primary">{labels.talkTitle}</h3>
            <ul className="flex flex-col gap-1">
              {settings.hotline ? (
                <li>
                  <a
                    href={`tel:${settings.hotline.replace(/[^\d+]/g, "")}`}
                    aria-label={labels.callPhone(settings.hotline)}
                    className={cx(
                      "inline-flex min-h-11 items-center gap-2 rounded-xs text-body font-semibold text-fg-primary hover:text-brand-primary-text",
                      focus,
                    )}
                  >
                    <IconPhone size={16} className="shrink-0 text-brand-primary-text" />
                    <span className="tabular-nums">{settings.hotline}</span>
                  </a>
                </li>
              ) : null}
              {email ? (
                <li>
                  <a
                    href={`mailto:${email}`}
                    className={cx(
                      "inline-flex min-h-11 items-center gap-2 rounded-xs text-body text-fg-secondary hover:text-brand-primary-text",
                      focus,
                    )}
                  >
                    <IconMail size={16} className="shrink-0 text-brand-primary-text" />
                    <span className="truncate">{email}</span>
                  </a>
                </li>
              ) : null}
              {waUrl ? (
                <li>
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cx(
                      "inline-flex min-h-11 items-center gap-2 rounded-xs text-body font-semibold text-status-success-text hover:underline",
                      focus,
                    )}
                  >
                    <IconChat size={16} className="shrink-0" />
                    {labels.whatsappCta}
                  </a>
                </li>
              ) : null}
            </ul>
          </article>
        ) : null}
      </div>
    </section>
  );
}
