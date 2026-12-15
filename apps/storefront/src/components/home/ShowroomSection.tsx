import { buttonClasses, cx, SectionTitle } from "@technova/ui";
import { IconChat, IconMail, IconMapPin, IconPhone } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import {
  addressLine,
  ownL10n,
  type BusinessSettings,
  type Weekday,
} from "../../lib/data/settings.ts";
import { hasShowroomInfo, whatsappHref } from "../../lib/home-sections.ts";
import { formatClock, rowDays, showroomHoursRows } from "../../lib/opening-hours.ts";
import { telHref } from "../../lib/showrooms.ts";
import { OpenNowStatus, type OpenNowLabels } from "./OpenNowStatus.tsx";

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const WEEKDAYS: Weekday[] = ["sat", "sun", "mon", "tue", "wed", "thu", "fri"];

export interface ShowroomLabels {
  title: string;
  subtitle: string;
  contactCta: string;
  locationTitle: string;
  directions: string;
  hoursTitle: string;
  closed: string;
  talkTitle: string;
  callNow: string;
  whatsappCta: string;
  postcode: string;
  mapPreview: string;
  everyDay: string;
  /** The open/closed badge and the "Today" line (texts with {day} and {time} left in). */
  status: Omit<OpenNowLabels, "days">;
  /** "Every day except {day}" */
  everyDayExcept: string;
  day: (d: Weekday) => string;
}

/**
 * Visit our showroom (T-01 198:310, #144): up to 3 info cards rendered solely from admin
 * business settings (address + map link, opening hours, direct contact). Never invents ratings,
 * reviews or contact numbers; returns null when business settings have no address.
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
  const rows = showroomHoursRows(hours);
  const bn = locale === "bn";
  const postcode =
    (bn ? settings.address?.bn?.postcode?.trim() : undefined) ||
    settings.address?.en?.postcode?.trim() ||
    undefined;
  const phone = settings.hotline || settings.phones?.[0]?.number;
  const holidayNote = ownL10n(settings.holiday_note, locale);
  const email = settings.emails?.sales ?? settings.emails?.support ?? settings.emails?.info;
  const waUrl = whatsappHref(settings.whatsapp);
  const hasContact = Boolean(phone || email || waUrl);

  if (!address && !rows.length && !hasContact) return null;
  const side = Boolean(rows.length || hasContact);

  const hoursList = rows.length ? (
    <div className="flex flex-col gap-3">
      <h3 className="text-h3 text-fg-primary">{labels.hoursTitle}</h3>
      <OpenNowStatus
        hours={hours}
        locale={bn ? "bn" : "en"}
        labels={{
          ...labels.status,
          days: Object.fromEntries(
            WEEKDAYS.map((d) => [d, labels.day(d)]),
          ) as OpenNowLabels["days"],
        }}
      />
      <ul className="flex flex-col gap-1.5 text-body text-fg-secondary">
        {rows.map((r) => {
          const days = r.except
            ? labels.everyDayExcept.replace("{day}", labels.day(r.except))
            : rowDays(r) === 7
              ? labels.everyDay
              : r.from === r.to
                ? labels.day(r.from)
                : `${labels.day(r.from)}–${labels.day(r.to)}`;
          return (
            <li key={`${r.from}-${r.to}`} className="flex flex-wrap justify-between gap-x-4">
              <span className="font-medium text-fg-primary">{days}</span>
              <span className="tabular-nums">
                {r.closed
                  ? labels.closed
                  : `${formatClock(r.open!, bn ? "bn" : "en")} – ${formatClock(r.close!, bn ? "bn" : "en")}`}
              </span>
            </li>
          );
        })}
      </ul>
      {holidayNote ? <p className="text-caption text-fg-muted">{holidayNote}</p> : null}
    </div>
  ) : null;

  const contact = hasContact ? (
    <div className="flex flex-col gap-3">
      <h3 className="text-h3 text-fg-primary">{labels.talkTitle}</h3>
      {phone ? (
        <p className="flex items-center gap-2 text-h3 font-semibold text-fg-primary tabular-nums">
          <IconPhone size={18} className="shrink-0 text-brand-primary-text" />
          {phone}
        </p>
      ) : null}
      {email ? (
        <a
          href={`mailto:${email}`}
          className={cx(
            "inline-flex min-h-11 w-fit items-center gap-2 rounded-xs text-body text-fg-secondary hover:text-brand-primary-text",
            focus,
          )}
        >
          <IconMail size={16} className="shrink-0 text-brand-primary-text" />
          <span className="truncate">{email}</span>
        </a>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        {phone ? (
          <a
            href={telHref(phone)}
            className={buttonClasses({ variant: "primary", className: "min-h-11 flex-1" })}
          >
            <IconPhone size={16} className="shrink-0" />
            {labels.callNow}
            <span className="sr-only"> {phone}</span>
          </a>
        ) : null}
        {waUrl ? (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonClasses({ variant: "secondary", className: "min-h-11 flex-1" })}
          >
            <IconChat size={16} className="shrink-0 text-status-success-text" />
            {labels.whatsappCta}
          </a>
        ) : null}
      </div>
    </div>
  ) : null;

  return (
    <section aria-labelledby="home-showroom" className="flex flex-col gap-4">
      <SectionTitle
        id="home-showroom"
        title={labels.title}
        subtitle={labels.subtitle}
        {...(contactHref ? { link: { href: contactHref, label: labels.contactCta } } : {})}
      />
      {/* One wide banner (owner, 15 Dec 2026): a brand-colour panel with the address and the way
          there, and a white panel with the hours and the team. No drawn map. */}
      <div
        className={cx(
          "grid overflow-hidden rounded-2xl border border-line-default bg-surface-card",
          address && side ? "lg:grid-cols-[5fr_7fr]" : "",
        )}
      >
        {address ? (
          <div className="relative flex flex-col gap-4 overflow-hidden bg-linear-to-br/srgb from-brand-primary to-brand-primary-dark p-6 text-fg-inverse md:p-8">
            <span
              aria-hidden="true"
              className="absolute -top-16 -right-16 size-56 rounded-full bg-fg-inverse/10"
            />
            <span
              aria-hidden="true"
              className="absolute -right-6 -bottom-20 size-40 rounded-full bg-fg-inverse/10"
            />
            <IconMapPin
              aria-hidden="true"
              size={56}
              className="absolute right-8 bottom-8 opacity-15 max-sm:hidden"
            />
            <span
              aria-hidden="true"
              className="relative flex size-12 items-center justify-center rounded-full bg-surface-card text-brand-primary-text shadow-promo"
            >
              <IconMapPin size={22} />
            </span>
            <h3 className="relative text-h2">{labels.locationTitle}</h3>
            <p className="relative text-body text-fg-inverse-muted">
              {address}
              {postcode ? (
                <>
                  <br />
                  <span className="tabular-nums">
                    {labels.postcode} {postcode}
                  </span>
                </>
              ) : null}
            </p>
            {mapUrl ? (
              <a
                href={mapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cx(
                  "relative mt-auto inline-flex min-h-11 w-fit items-center gap-2 rounded-sm bg-surface-card px-4 py-2 text-body font-semibold text-brand-primary-text hover:bg-brand-primary-soft",
                  focus,
                )}
              >
                <IconMapPin size={16} />
                {labels.directions}
              </a>
            ) : null}
          </div>
        ) : null}
        {side ? (
          <div
            className={cx(
              "grid gap-6 p-6 md:p-8",
              hoursList && contact ? "md:grid-cols-2 md:divide-x md:divide-line-default" : "",
            )}
          >
            {hoursList ? <div className={contact ? "md:pr-6" : ""}>{hoursList}</div> : null}
            {contact ? <div className={hoursList ? "md:pl-6" : ""}>{contact}</div> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
