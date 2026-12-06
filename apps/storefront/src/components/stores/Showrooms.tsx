import { Breadcrumb, cx, formatNumber } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { localeUrl } from "../../i18n/alternates.ts";
import { href } from "../../lib/catalog/categories.ts";
import { openingHoursRows } from "../../lib/opening-hours.ts";
import { routes, storePath } from "../../lib/routes.ts";
import { site, siteUrl } from "../../lib/site.ts";
import {
  cityCounts,
  filterOutlets,
  hoursSummary,
  locatorControls,
  openState,
  showroomJsonLd,
  telHref,
  type OpenState,
  type Outlet,
} from "../../lib/showrooms.ts";

// Store locator and showroom detail (F-37 252:55944, F-51 252:60921, issue 932).
// One card per published outlet. Search and city chips appear only when there are several.
// No map iframe: the storefront CSP blocks frames, so directions are a link to the map URL.

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const tap =
  "inline-block min-h-11 min-w-11 max-w-full break-words rounded-xs font-semibold underline-offset-2 hover:underline";
const link = cx(tap, "text-brand-primary-text", focus);
const mainClass = "mx-auto flex w-full min-w-0 max-w-page flex-col gap-6 px-gutter pt-6 pb-16";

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

function listHref(locale: Locale, q: string, city: string): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (city) params.set("city", city);
  const query = params.toString();
  return href(routes.stores, locale) + (query ? `?${query}` : "");
}

function chip(current: boolean): string {
  return cx(
    "inline-block min-h-11 min-w-11 max-w-full break-words rounded-full border px-4 py-2 text-center text-body font-semibold",
    current
      ? "border-brand-primary bg-brand-primary text-brand-on-primary"
      : "border-line-default bg-surface-card text-fg-primary",
    focus,
  );
}

function Status({
  state,
  openTill,
  closed,
}: {
  state: OpenState;
  openTill: string;
  closed: string;
}) {
  if (state.kind === "unknown") return null;
  if (state.kind === "closed") {
    return (
      <p data-testid="store-status" className="text-body font-semibold text-fg-secondary">
        {closed}
      </p>
    );
  }
  return (
    <p
      data-testid="store-status"
      className="inline-flex w-fit items-center rounded-full bg-status-success-soft px-3 py-1 text-caption font-semibold text-status-success-text"
    >
      {openTill}
    </p>
  );
}

function External({ href: url, children }: { href: string; children: string }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className={link}>
      {children}
    </a>
  );
}

function hourLines(outlet: Outlet, dayLabel: DayLabel, closed: string) {
  return openingHoursRows(outlet.hours).map((row) => ({
    label: row.from === row.to ? dayLabel(row.from) : `${dayLabel(row.from)}–${dayLabel(row.to)}`,
    value: row.closed ? closed : `${row.open}–${row.close}`,
  }));
}

export async function StoreLocator({
  locale,
  outlets,
  q,
  city,
  queried,
  now,
}: {
  locale: Locale;
  outlets: readonly Outlet[];
  q: string;
  /** Applied city. Empty when the query names no published city. */
  city: string;
  /** The URL has a search or a city query, known or not. */
  queried: boolean;
  now: Date;
}) {
  const [t, tFooter, days, tCommon, tCategory] = await Promise.all([
    getTranslations({ locale, namespace: "stores" }),
    getTranslations({ locale, namespace: "footer" }),
    getTranslations({ locale, namespace: "daysShort" }),
    getTranslations({ locale, namespace: "common" }),
    getTranslations({ locale, namespace: "category" }),
  ]);
  const shown = filterOutlets(outlets, q, city);
  const controls = locatorControls(outlets);
  const counts = cityCounts(outlets);
  const dayLabel: DayLabel = (day) => days(day);
  const summary =
    outlets.length === 1 ? hoursSummary(outlets[0]!.hours, dayLabel, tFooter("closed")) : undefined;
  const countLine =
    outlets.length > 1
      ? counts.length > 1
        ? t("outletsCities", {
            count: outlets.length,
            n: formatNumber(outlets.length),
            cities: counts.length,
            c: formatNumber(counts.length),
          })
        : t("outlets", { count: outlets.length, n: formatNumber(outlets.length) })
      : undefined;
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("title"), path: routes.stores },
  ];

  return (
    <main id="main" className={mainClass}>
      <JsonLd data={breadcrumbLd(crumbs, locale)} />
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[{ label: tCommon("home"), href: href("/", locale) }, { label: t("title") }]}
      />
      <header className="flex min-w-0 flex-col gap-2">
        <h1 className="text-display break-words text-fg-primary">{t("heading")}</h1>
        {summary || countLine ? (
          <p className="max-w-3xl text-body-lg break-words text-fg-secondary">
            {summary ?? countLine}
          </p>
        ) : null}
      </header>

      {controls.search ? (
        <form
          role="search"
          method="get"
          action={href(routes.stores, locale)}
          aria-label={t("searchLabel")}
          className="flex flex-col gap-3 sm:flex-row sm:items-center"
        >
          {city ? <input type="hidden" name="city" value={city} /> : null}
          <label htmlFor="store-search" className="sr-only">
            {t("searchLabel")}
          </label>
          <input
            id="store-search"
            name="q"
            type="search"
            defaultValue={q}
            placeholder={t("searchPlaceholder")}
            className="h-11 w-full min-w-0 rounded-input border border-line-strong bg-surface-card px-3 text-body text-fg-primary"
          />
          <button
            type="submit"
            className={cx(
              "inline-flex min-h-11 items-center justify-center rounded-full bg-brand-primary px-5 font-semibold text-brand-on-primary",
              focus,
            )}
          >
            {t("searchSubmit")}
          </button>
        </form>
      ) : null}

      {controls.cities ? (
        <nav aria-label={t("cities")} className="flex flex-wrap gap-2">
          <a
            href={listHref(locale, q, "")}
            aria-current={city ? undefined : "page"}
            className={chip(!city)}
          >
            {t("allCities")}
          </a>
          {counts.map((entry) => (
            <a
              key={entry.city}
              href={listHref(locale, q, entry.city)}
              aria-current={entry.city === city ? "page" : undefined}
              className={chip(entry.city === city)}
            >
              {t("cityCount", { city: entry.city, n: formatNumber(entry.count) })}
            </a>
          ))}
        </nav>
      ) : null}

      {!outlets.length ? (
        <p data-testid="stores-empty" className="text-body text-fg-secondary">
          {t("empty")}
        </p>
      ) : !shown.length ? (
        <div className="flex flex-col items-start gap-2">
          <p className="text-body text-fg-secondary">{t("noMatches")}</p>
          <a href={href(routes.stores, locale)} className={link}>
            {t("clear")}
          </a>
        </div>
      ) : (
        <div data-testid="store-list" className="flex flex-col gap-4">
          {shown.map((outlet) => (
            <StoreCard
              key={outlet.slug}
              locale={locale}
              outlet={outlet}
              now={now}
              view={t("view")}
              closed={t("closed")}
              openLabel={(time) => t("openTill", { time })}
              hoursLabel={t("hours")}
              hours={
                outlets.length > 1
                  ? hoursSummary(outlet.hours, dayLabel, tFooter("closed"))
                  : undefined
              }
              directions={
                outlets.length > 1 && outlet.name
                  ? t("directionsTo", { name: outlet.name })
                  : tFooter("directions")
              }
              callLabel={(phone) => t("call", { phone })}
            />
          ))}
        </div>
      )}
      {queried && shown.length ? (
        <a href={href(routes.stores, locale)} className={link}>
          {t("clear")}
        </a>
      ) : null}
    </main>
  );
}

function StoreCard({
  locale,
  outlet,
  now,
  view,
  closed,
  openLabel,
  hoursLabel,
  hours,
  directions,
  callLabel,
}: {
  locale: Locale;
  outlet: Outlet;
  now: Date;
  view: string;
  closed: string;
  openLabel: (time: string) => string;
  hoursLabel: string;
  hours?: string;
  directions: string;
  callLabel: (phone: string) => string;
}) {
  const name = outlet.name || site.name;
  const state = openState(outlet.hours, now);
  const phone = outlet.phone ?? outlet.phones[0]?.number;
  return (
    <article
      data-testid="store-card"
      className="flex min-w-0 flex-col gap-3 rounded-card border border-line-default bg-surface-card p-5 md:p-8"
    >
      <h2 className="text-h2 break-words text-fg-primary">
        <a
          href={href(storePath(outlet.slug), locale)}
          className={cx(tap, "text-fg-primary no-underline hover:underline", focus)}
        >
          {name}
        </a>
      </h2>
      <p className="text-body break-words text-fg-secondary">{outlet.address}</p>
      <Status
        state={state}
        closed={closed}
        openTill={state.kind === "open" ? openLabel(state.close) : ""}
      />
      {hours ? (
        <p className="text-body break-words text-fg-primary">
          <span className="sr-only">{hoursLabel}: </span>
          {hours}
        </p>
      ) : null}
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap sm:gap-x-6">
        {phone ? (
          <a
            href={telHref(phone)}
            aria-label={callLabel(phone)}
            className={cx(tap, "text-fg-primary", focus)}
          >
            {phone}
          </a>
        ) : null}
        {outlet.mapsUrl ? <External href={outlet.mapsUrl}>{directions}</External> : null}
        <a href={href(storePath(outlet.slug), locale)} className={link}>
          {view}
        </a>
      </div>
    </article>
  );
}

export async function ShowroomDetail({
  locale,
  outlet,
  others,
  now,
}: {
  locale: Locale;
  outlet: Outlet;
  others: readonly Outlet[];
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
  const hours = hourLines(outlet, dayLabel, tFooter("closed"));
  const schema = showroomJsonLd(outlet, localeUrl(path, locale, siteUrl()));
  const crumbs = [
    { name: tCommon("home"), path: "/" },
    { name: t("title"), path: routes.stores },
    { name, path },
  ];

  return (
    <main id="main" className={mainClass}>
      <JsonLd data={breadcrumbLd(crumbs, locale)} />
      {schema ? <JsonLd data={schema} /> : null}
      <Breadcrumb
        label={tCategory("breadcrumb")}
        items={[
          { label: tCommon("home"), href: href("/", locale) },
          { label: t("title"), href: href(routes.stores, locale) },
          { label: name },
        ]}
      />
      <header className="flex min-w-0 flex-col gap-2">
        <Status
          state={state}
          closed={t("closed")}
          openTill={state.kind === "open" ? t("openTill", { time: state.close }) : ""}
        />
        <h1 id="store-name" className="text-display break-words text-fg-primary">
          {name}
        </h1>
        {outlet.tagline ? (
          <p className="text-body-lg break-words text-fg-secondary">{outlet.tagline}</p>
        ) : null}
      </header>
      <article
        aria-labelledby="store-name"
        data-testid="store-detail"
        className="flex min-w-0 flex-col gap-5 rounded-card border border-line-default bg-surface-card p-5 md:p-8"
      >
        <div className="flex flex-col gap-1">
          <h2 className="text-caption font-semibold text-fg-secondary">{t("address")}</h2>
          <p className="text-body break-words text-fg-primary">{outlet.address}</p>
          {outlet.mapsUrl ? (
            <External href={outlet.mapsUrl}>{tFooter("directions")}</External>
          ) : null}
        </div>
        {outlet.phone ? (
          <Fact
            label={t("phone")}
            value={outlet.phone}
            href={telHref(outlet.phone)}
            call={t("call", { phone: outlet.phone })}
          />
        ) : null}
        {outlet.phones.map((phone) => (
          <Fact
            key={`${phone.label}:${phone.number}`}
            label={phone.label || t("phone")}
            value={phone.number}
            href={telHref(phone.number)}
            call={t("call", { phone: phone.number })}
          />
        ))}
        {outlet.email ? (
          <Fact label={t("email")} value={outlet.email} href={`mailto:${outlet.email}`} />
        ) : null}
        {outlet.whatsapp ? (
          <div className="flex flex-col gap-1">
            <h2 className="text-caption font-semibold text-fg-secondary">{t("whatsapp")}</h2>
            <External href={outlet.whatsapp}>{t("whatsapp")}</External>
          </div>
        ) : null}
        {hours.length ? (
          <div className="flex flex-col gap-1">
            <h2 className="text-caption font-semibold text-fg-secondary">{t("hours")}</h2>
            <dl
              data-testid="store-hours"
              className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body"
            >
              {hours.map((row) => (
                <div key={row.label} className="contents">
                  <dt className="text-fg-secondary">{row.label}</dt>
                  <dd className="text-fg-primary tabular-nums">{row.value}</dd>
                </div>
              ))}
            </dl>
            {outlet.holidayNote ? (
              <p className="text-body break-words text-fg-secondary">{outlet.holidayNote}</p>
            ) : null}
          </div>
        ) : null}
      </article>
      {others.length ? (
        <section className="flex flex-col gap-3" aria-labelledby="other-showrooms">
          <h2 id="other-showrooms" className="text-h2 text-fg-primary">
            {t("other")}
          </h2>
          <ul className="flex flex-col gap-3">
            {others.map((other) => (
              <li key={other.slug} className="min-w-0">
                <a href={href(storePath(other.slug), locale)} className={link}>
                  {other.name || site.name}
                </a>
                <p className="text-body break-words text-fg-secondary">{other.address}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}

function Fact({
  label,
  value,
  href: url,
  call,
}: {
  label: string;
  value: string;
  href: string;
  call?: string;
}) {
  return (
    <div className="flex flex-col gap-1">
      <h2 className="text-caption font-semibold text-fg-secondary">{label}</h2>
      <a href={url} aria-label={call} className={cx(tap, "w-fit break-all text-fg-primary", focus)}>
        {value}
      </a>
    </div>
  );
}
