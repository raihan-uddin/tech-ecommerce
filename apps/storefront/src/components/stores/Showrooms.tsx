import { Breadcrumb, buttonClasses, cx } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { localeUrl } from "../../i18n/alternates.ts";
import { href } from "../../lib/catalog/categories.ts";
import type { BusinessSettings } from "../../lib/data/settings.ts";
import { routes, storePath } from "../../lib/routes.ts";
import { site, siteUrl } from "../../lib/site.ts";
import {
  hoursSummary,
  openState,
  telHref,
  type OpenState,
  type Outlet,
} from "../../lib/showrooms.ts";
import { localBusiness } from "../../lib/structured-data.ts";

// Store locator and showroom detail (F-37 252:55944, F-51 252:60921, M31 138:1583, M32 138:1679,
// issue 932) for the one showroom in business settings. Left out until something backs them:
// search, city chips, distance and "near me", cart or outlet stock, photos, services, parking and
// Google reviews. No map: the storefront CSP blocks frames, so directions are a link to the map URL.

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const link = cx(
  "inline-flex min-h-11 min-w-11 max-w-full items-center break-all rounded-xs font-semibold text-brand-primary-text underline-offset-2 hover:underline md:min-h-0 md:min-w-0",
  focus,
);
const mainClass = "mx-auto flex w-full min-w-0 max-w-page flex-col px-gutter pt-5 pb-20";

type DayLabel = (day: Outlet["hours"][number]["day"]) => string;

function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}

function breadcrumbLd(crumbs: { name: string; path: string }[], locale: Locale) {
  const origin = siteUrl();
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: crumb.name,
      item: localeUrl(crumb.path, locale, origin),
    })),
  };
}

/** Open or closed now. A line on the locator card (252:55979, 138:1601), a pill on the detail page (252:60927). */
function Status({
  state,
  openTill,
  closed,
  pill,
}: {
  state: OpenState;
  openTill: string;
  closed: string;
  pill?: boolean;
}) {
  if (state.kind === "unknown") return null;
  const open = state.kind === "open";
  return (
    <p
      data-testid="store-status"
      className={cx(
        "flex w-fit items-center gap-1.5 text-caption font-semibold",
        open ? "text-status-success-text" : "text-status-danger-text",
        pill && "rounded-full px-3 py-1.5",
        pill && (open ? "bg-status-success-soft" : "bg-status-danger-soft"),
      )}
    >
      <span aria-hidden className={cx("size-2 rounded-full bg-current", !pill && "md:hidden")} />
      {open ? openTill : closed}
    </p>
  );
}

function Actions({
  outlet,
  directions,
  call,
  className,
  item,
  children,
}: {
  outlet: Outlet;
  directions: string;
  /** Visible label. The number follows it for screen readers. */
  call: string;
  className: string;
  /** Extra classes for each button. */
  item?: string;
  children?: ReactNode;
}) {
  const phone = outlet.phone ?? outlet.phones[0]?.number;
  if (!outlet.mapsUrl && !phone && !children) return null;
  return (
    <div className={className}>
      {outlet.mapsUrl ? (
        <a
          href={outlet.mapsUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClasses({ className: item })}
        >
          {directions}
        </a>
      ) : null}
      {phone ? (
        <a
          href={telHref(phone)}
          className={buttonClasses({ variant: "secondary", className: item })}
        >
          {call}
          <span className="sr-only"> {phone}</span>
        </a>
      ) : null}
      {children}
    </div>
  );
}

export async function StoreLocator({
  locale,
  outlet,
  now,
}: {
  locale: Locale;
  outlet: Outlet | undefined;
  now: Date;
}) {
  const [t, tFooter, days, tCommon, tCategory] = await Promise.all([
    getTranslations({ locale, namespace: "stores" }),
    getTranslations({ locale, namespace: "footer" }),
    getTranslations({ locale, namespace: "daysShort" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
  ]);
  const dayLabel: DayLabel = (day) => days(day);
  const summary = outlet ? hoursSummary(outlet.hours, dayLabel, tFooter("closed")) : undefined;
  const state = outlet ? openState(outlet.hours, now) : undefined;
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("title"), path: routes.stores },
  ];

  return (
    <main id="main" className={cx(mainClass, "gap-3.5 md:gap-6")}>
      <JsonLd data={breadcrumbLd(crumbs, locale)} />
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: t("title") }]}
      />
      <header className="flex min-w-0 flex-col gap-1">
        <h1 className="text-h2 break-words text-fg-primary md:text-h1">{t("heading")}</h1>
        {summary ? <p className="text-body break-words text-fg-secondary">{summary}</p> : null}
      </header>

      {outlet && state ? (
        <div data-testid="store-list" className="flex flex-col gap-3 lg:max-w-110">
          <article
            data-testid="store-card"
            className="flex min-w-0 flex-col gap-1 rounded-card-phone border border-line-default bg-surface-card p-3.5 md:gap-2 md:rounded-card md:p-4.5"
          >
            <h2 className="text-body-lg font-semibold break-words text-fg-primary md:text-h3">
              {outlet.name || site.name}
            </h2>
            <p className="text-body-sm break-words text-fg-secondary md:text-body">
              {outlet.address}
            </p>
            <Status
              state={state}
              closed={t("closed")}
              openTill={state.kind === "open" ? t("openTill", { time: state.close }) : ""}
            />
            {outlet.phones.length ? (
              <dl className="hidden flex-col gap-1 rounded-md bg-surface-page px-3 py-2.5 text-caption md:flex">
                {outlet.phones.map((phone) => (
                  <div
                    key={`${phone.label}:${phone.number}`}
                    className="flex justify-between gap-4"
                  >
                    <dt className="break-words text-fg-secondary">{phone.label || t("phone")}</dt>
                    <dd className="font-semibold text-fg-primary">{phone.number}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <Actions
              outlet={outlet}
              directions={tFooter("directions")}
              call={t("callShort")}
              className="flex flex-wrap gap-2 max-md:pt-1"
            >
              <a
                href={href(storePath(outlet.slug), locale)}
                className={buttonClasses({ variant: "ghost" })}
              >
                {t("view")}
              </a>
            </Actions>
          </article>
        </div>
      ) : (
        <p data-testid="stores-empty" className="text-body text-fg-secondary">
          {t("empty")}
        </p>
      )}
    </main>
  );
}

export async function ShowroomDetail({
  locale,
  settings,
  outlet,
  now,
}: {
  locale: Locale;
  settings: BusinessSettings;
  outlet: Outlet;
  now: Date;
}) {
  const [t, tFooter, days, tCommon, tCategory] = await Promise.all([
    getTranslations({ locale, namespace: "stores" }),
    getTranslations({ locale, namespace: "footer" }),
    getTranslations({ locale, namespace: "daysShort" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
  ]);
  const name = outlet.name || site.name;
  const state = openState(outlet.hours, now);
  const path = storePath(outlet.slug);
  const dayLabel: DayLabel = (day) => days(day);
  const hours = hoursSummary(outlet.hours, dayLabel, tFooter("closed"));
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("title"), path: routes.stores },
    { name, path },
  ];
  const dot = (
    <span aria-hidden className="text-fg-muted">
      ·
    </span>
  );

  return (
    <main id="main" className={cx(mainClass, "gap-3.5 md:gap-8")}>
      <JsonLd data={breadcrumbLd(crumbs, locale)} />
      <JsonLd data={localBusiness(settings, localeUrl(path, locale, siteUrl()), site.name)} />
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: href("/", locale) },
          { label: t("title"), href: href(routes.stores, locale) },
          { label: name },
        ]}
      />
      <div className="flex min-w-0 flex-col gap-3.5 lg:flex-row lg:items-start lg:gap-8">
        <div className="flex min-w-0 flex-col gap-3.5 md:gap-4 lg:flex-1">
          <Status
            pill
            state={state}
            closed={t("closed")}
            openTill={state.kind === "open" ? t("openTill", { time: state.close }) : ""}
          />
          <h1 className="text-h4 font-extrabold break-words text-fg-primary md:text-lead md:font-extrabold">
            {name}
          </h1>
          {outlet.tagline ? (
            <p className="text-body break-words text-fg-secondary">{outlet.tagline}</p>
          ) : null}
          <dl
            data-testid="store-detail"
            className="flex min-w-0 flex-col gap-2.5 rounded-card-phone border border-line-default bg-surface-card p-3.5 md:gap-0 md:rounded-2xl md:p-0"
          >
            <Row label={t("address")}>{outlet.address}</Row>
            {outlet.phone || outlet.phones.length || outlet.whatsapp ? (
              <Row label={t("phone")}>
                <span className="flex flex-wrap items-center gap-x-2">
                  {outlet.phone ? (
                    <a
                      href={telHref(outlet.phone)}
                      aria-label={t("call", { phone: outlet.phone })}
                      className={link}
                    >
                      {outlet.phone}
                    </a>
                  ) : null}
                  {outlet.phones.map((phone, i) => (
                    <span
                      key={`${phone.label}:${phone.number}`}
                      className="flex items-center gap-x-2"
                    >
                      {outlet.phone || i ? dot : null}
                      <a
                        href={telHref(phone.number)}
                        aria-label={t("call", { phone: phone.number })}
                        className={link}
                      >
                        {phone.number}
                      </a>
                      {phone.label ? (
                        <span className="text-fg-secondary">({phone.label})</span>
                      ) : null}
                    </span>
                  ))}
                  {outlet.whatsapp ? (
                    <span className="flex items-center gap-x-2">
                      {outlet.phone || outlet.phones.length ? dot : null}
                      <a
                        href={outlet.whatsapp}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={link}
                      >
                        {t("whatsapp")}
                      </a>
                    </span>
                  ) : null}
                </span>
              </Row>
            ) : null}
            {outlet.email ? (
              <Row label={t("email")}>
                <a href={`mailto:${outlet.email}`} className={link}>
                  {outlet.email}
                </a>
              </Row>
            ) : null}
            {hours ? (
              <Row label={t("hours")}>
                <span data-testid="store-hours" className="tabular-nums">
                  {hours}
                </span>
                {outlet.holidayNote ? (
                  <span className="block text-fg-secondary">{outlet.holidayNote}</span>
                ) : null}
              </Row>
            ) : null}
          </dl>
        </div>
        <Actions
          outlet={outlet}
          directions={tFooter("directions")}
          call={t("callStore")}
          className="flex min-w-0 gap-2.5 lg:w-105 lg:shrink-0"
          item="min-w-0 flex-1"
        />
      </div>
    </main>
  );
}

/** One line of the details card: label over value on phones (138:1697), side by side from md (252:60941). */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 md:flex-row md:gap-6 md:border-b md:border-line-default md:px-6 md:py-3.5 md:last:border-b-0">
      <dt className="text-micro text-fg-muted md:w-27.5 md:shrink-0 md:text-body md:font-semibold md:text-fg-secondary">
        {label}
      </dt>
      <dd className="min-w-0 text-body-sm break-words text-fg-primary md:flex-1 md:text-body">
        {children}
      </dd>
    </div>
  );
}
