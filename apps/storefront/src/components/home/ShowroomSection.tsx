import { buttonClasses, cx, SectionTitle } from "@technova/ui";
import { IconCalendar, IconChat, IconMail, IconMapPin, IconPhone } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import type { ReactNode } from "react";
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

const CARD_COLS: Record<number, string> = {
  1: "md:grid-cols-1",
  2: "md:grid-cols-2",
  3: "md:grid-cols-3",
};

const CARD =
  "flex flex-col gap-3 overflow-hidden rounded-card border border-line-default bg-surface-card p-6";

// The home promo gradients (theme tokens): one colour per card, like the promo banners. Only the
// icon sits on the band; every text stays on the white card (white on the orange is below AA).
type Tone = "teal" | "orange" | "purple";
const TONES: Record<Tone, string> = {
  teal: "from-promo-teal-from to-promo-teal-to",
  orange: "from-promo-orange-from to-promo-orange-to",
  purple: "from-promo-purple-from to-promo-purple-to",
};
const ICON_TEXT: Record<Tone, string> = {
  teal: "text-promo-teal-from",
  orange: "text-promo-orange-to",
  purple: "text-promo-purple-from",
};

/** The coloured top band of a card, with the icon in a white disc (decorative). */
function CardBand({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <div
      aria-hidden="true"
      className={cx(
        "relative -mx-6 -mt-6 mb-1 flex h-20 items-center overflow-hidden bg-linear-to-r/srgb px-6",
        TONES[tone],
      )}
    >
      <span className="absolute -top-8 -right-6 size-28 rounded-full bg-fg-inverse/10" />
      <span className="absolute right-20 -bottom-10 size-20 rounded-full bg-fg-inverse/10" />
      <span
        className={cx(
          "relative flex size-12 items-center justify-center rounded-full bg-surface-card shadow-promo",
          ICON_TEXT[tone],
        )}
      >
        {children}
      </span>
    </div>
  );
}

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

  const cardCount = (address ? 1 : 0) + (rows.length ? 1 : 0) + (hasContact ? 1 : 0);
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
          <article className={CARD}>
            <CardBand tone="teal">
              <IconMapPin size={22} />
            </CardBand>
            <h3 className="text-h3 text-fg-primary">{labels.locationTitle}</h3>
            <p className="text-body text-fg-secondary">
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
              <div className="mt-auto flex flex-col gap-3 pt-1">
                {/* No map is loaded: a styled placeholder that links to the shop's own map URL. */}
                <a
                  href={mapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={labels.mapPreview}
                  className={cx(
                    "relative flex h-28 items-center justify-center overflow-hidden rounded-lg bg-linear-to-br/srgb text-fg-inverse",
                    TONES.teal,
                    focus,
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 top-1/3 h-px bg-fg-inverse/20"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 top-2/3 h-px bg-fg-inverse/20"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-1/4 w-px bg-fg-inverse/20"
                  />
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-3/4 w-px bg-fg-inverse/20"
                  />
                  <span className="relative flex size-14 items-center justify-center rounded-full bg-fg-inverse/20 ring-4 ring-fg-inverse/10">
                    <IconMapPin size={28} />
                  </span>
                </a>
                <a
                  href={mapUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cx(
                    "inline-flex min-h-11 w-fit items-center gap-1.5 rounded-xs text-body font-semibold text-promo-teal-from hover:underline",
                    focus,
                  )}
                >
                  <IconMapPin size={16} />
                  {labels.directions}
                </a>
              </div>
            ) : null}
          </article>
        ) : null}

        {rows.length ? (
          <article className={CARD}>
            <CardBand tone="orange">
              <IconCalendar size={22} />
            </CardBand>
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
                  <li key={`${r.from}-${r.to}`}>
                    {r.closed ? (
                      <>
                        <span className="font-medium text-fg-primary">{days}</span>
                        {`: ${labels.closed}`}
                      </>
                    ) : (
                      <>
                        <span className="font-medium text-fg-primary">{days}</span>
                        <span className="tabular-nums">
                          {` · ${formatClock(r.open!, bn ? "bn" : "en")} – ${formatClock(r.close!, bn ? "bn" : "en")}`}
                        </span>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            {holidayNote ? <p className="text-caption text-fg-muted">{holidayNote}</p> : null}
          </article>
        ) : null}

        {hasContact ? (
          <article className={CARD}>
            <CardBand tone="purple">
              <IconPhone size={22} />
            </CardBand>
            <h3 className="text-h3 text-fg-primary">{labels.talkTitle}</h3>
            {phone ? (
              <p className="text-body font-semibold text-fg-primary tabular-nums">{phone}</p>
            ) : null}
            {email ? (
              <a
                href={`mailto:${email}`}
                className={cx(
                  "inline-flex min-h-11 items-center gap-2 rounded-xs text-body text-fg-secondary hover:text-brand-primary-text",
                  focus,
                )}
              >
                <IconMail size={16} className="shrink-0 text-promo-purple-from" />
                <span className="truncate">{email}</span>
              </a>
            ) : null}
            <div className="mt-auto flex flex-col gap-2 pt-1 sm:flex-row md:flex-col xl:flex-row">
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
          </article>
        ) : null}
      </div>
    </section>
  );
}
