import { cx, Logo, type LogoSet } from "@technova/ui";
import { IconLock, IconMail, IconMapPin, IconPhone } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import type { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { href, type CategoryNode } from "../../lib/catalog/categories.ts";
import { CookieSettingsButton } from "../consent/Consent.tsx";
import {
  addressLine,
  footerAbout,
  pickL10n,
  type BusinessSettings,
} from "../../lib/data/settings.ts";
import { serviceHighlights } from "../highlights.ts";
import { knownMarks, MARKS, MASTERCARD_DISCS, securedGateway } from "./payment-marks.ts";
import { hasContentPage } from "../../lib/content.ts";
import { formatHours, openingHoursRows } from "../../lib/opening-hours.ts";
import { routes } from "../../lib/routes.ts";

export type FooterT = Awaited<ReturnType<typeof getTranslations<"footer">>>;
/** Short day names ("Sat"): the opening hours are compact rows of day ranges. */
export type DaysT = Awaited<ReturnType<typeof getTranslations<"daysShort">>>;

// Below lg the links are 44 px tall rows (issue 761); the desktop footer keeps its text links.
const tall = "max-lg:flex max-lg:min-h-11 max-lg:items-center";
// Secondary text on the dark footer (Figma 3:204, 3:232 use `text/muted`, which is only 3.6–3.9:1
// on this band): the inverse subtle token, 6.8–7.3:1, so it passes WCAG AA (issue 1098).
const linkBase =
  "rounded-xs text-body hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";
const link = cx(linkBase, "text-fg-inverse-subtle hover:text-fg-inverse");
// Contact lines (3:205-3:218): white text, icons in the brand highlight colour.
const contact = cx(linkBase, "text-fg-inverse");

const SOCIAL = ["facebook", "linkedin", "youtube", "instagram", "tiktok"] as const;
/** Network names (proper nouns, not translated) and the short sign in the round button (3:219). */
const SOCIAL_NAMES: Record<(typeof SOCIAL)[number], [name: string, sign: string]> = {
  facebook: ["Facebook", "f"],
  linkedin: ["LinkedIn", "in"],
  youtube: ["YouTube", "▶"],
  instagram: ["Instagram", "◎"],
  tiktok: ["TikTok", "♪"],
};

const mark = "flex h-8.5 large-text:h-auto min-w-15 items-center justify-center rounded-sm px-2";
const plainMark = cx(mark, "bg-surface-card text-caption font-bold text-fg-primary");
// The middle dot before a legal id (125:84): 10 + 4 + 6 px, and the item's own 4 px gap.
const dot =
  "lg:before:ms-2.5 lg:before:me-1.5 lg:before:w-1 lg:before:text-center lg:before:content-['·']";

function Column({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-3 lg:flex-1">
      <h2 className="text-h3 text-fg-inverse">{title}</h2>
      <ul className="flex flex-col gap-2 lg:gap-3">{children}</ul>
    </div>
  );
}

export interface FooterProps {
  locale: Locale;
  t: FooterT;
  days: DaysT;
  name: string;
  logo: LogoSet;
  categories: CategoryNode[];
  /** Admin business settings (issue 367); null until the endpoint exists: contact blocks are hidden. */
  settings: BusinessSettings | null;
  installation: boolean;
  year: number;
  /** "Cookie settings" (reopens the consent banner); only when the store loads analytics. */
  cookieSettings?: string | undefined;
  /**
   * Online payment methods switched on in admin; cash on delivery always shows, the showroom while
   * store pickup is on.
   * Names without a mark here (a gateway added later) are left out.
   */
  paymentMarks?: readonly string[] | undefined;
  /** Card gateway name from settings ("secured by …"); no line without it. */
  paymentGateway?: string | null | undefined;
  /** Blog link, only when this language has a published article (issue 519). */
  guides?: boolean;
  /** Info pages unpublished in the CMS: no link to them (issue 1893). */
  hiddenPages?: readonly string[];
  /** "Pay at showroom" mark; off while store pickup is switched off (issue 1434). */
  showroomPay?: boolean;
  /**
   * Published CMS footer columns (issue 533). Locale-free paths. When set, they replace the
   * customer-care, shop and company columns. Opening hours move under the brand block.
   */
  columns?: readonly { title: string; links: readonly { label: string; href: string }[] }[];
}

/**
 * Footer / Desktop (3:153 in T-01 198:386), single column on phones: the service strip, the brand
 * column (320) with three link columns, and the bottom bar. Every business detail comes from
 * admin settings and is hidden when empty. Payment marks are 60x34 text marks, Mastercard its
 * two discs (232:812): cash on delivery and pay at showroom, plus the online methods the shop
 * has switched on. The newsletter column ships with its own issue.
 */
export function Footer({
  locale,
  t,
  days,
  name,
  logo,
  categories,
  settings: s,
  installation,
  year,
  cookieSettings,
  paymentMarks = [],
  paymentGateway,
  guides = false,
  hiddenPages = [],
  showroomPay = true,
  columns,
}: FooterProps) {
  const marks = knownMarks(paymentMarks);
  const gateway = securedGateway(marks, paymentGateway);
  const highlights = serviceHighlights(s, locale, installation, t);
  const address = s ? addressLine(s, locale) : undefined;
  const about = footerAbout(s, locale);
  const email = s?.emails?.support ?? s?.emails?.info;
  const legalName = s?.legal_name || pickL10n(s?.trading_name, locale) || name;
  const legal = s?.legal
    ? (
        [
          ["tradeLicence", s.legal.trade_licence],
          ["tin", s.legal.tin],
          ["bin", s.legal.bin],
          ["dbid", s.legal.dbid],
        ] as const
      ).filter(([, v]) => v?.trim())
    : [];
  const social = SOCIAL.filter((k) => s?.social?.[k]);
  const hours = openingHoursRows(s?.opening_hours ?? []);
  // Info pages: a client without the page's text gets no link (lib/content.ts).
  const careLinks = (
    [
      ["help", routes.help, "help"],
      ["howToBuy", routes.howToBuy, "how-to-buy"],
      ["trackOrder", routes.trackOrder, "track-order"],
      ["faq", routes.faq, "faq"],
      ["delivery", routes.delivery, "delivery"],
      ["warranty", routes.warranty, "warranty"],
    ] as const
  ).filter(([, , slug]) => hasContentPage(slug, locale) && !hiddenPages.includes(slug));
  const documented = (
    [
      ["about", routes.about, "about"],
      ["contact", routes.contact, "contact"],
      ["terms", routes.terms, "terms"],
      ["privacy", routes.privacy, "privacy"],
    ] as const
  ).filter(([, , slug]) => hasContentPage(slug, locale) && !hiddenPages.includes(slug));
  // The store locator is not a Markdown page: it shows when settings publish an address in this
  // locale (the page is empty and noindex without one).
  const storeLink = s && addressLine(s, locale) ? [["stores", routes.stores] as const] : [];
  const contactAt = documented.findIndex(([, , slug]) => slug === "contact");
  const aboutAt = documented.findIndex(([, , slug]) => slug === "about");
  const insertAt = contactAt >= 0 ? contactAt + 1 : aboutAt >= 0 ? aboutAt + 1 : 0;
  const guideLink = guides ? [["guides", routes.guides] as const] : [];
  const aboutEnd = aboutAt >= 0 ? aboutAt + 1 : 0;
  const documentedLinks = documented.map(([key, path]) => [key, path] as const);
  const companyLinks = [
    ...documentedLinks.slice(0, aboutEnd),
    ...guideLink,
    ...documentedLinks.slice(aboutEnd, insertAt),
    ...storeLink,
    ...documentedLinks.slice(insertAt),
  ];

  return (
    <footer className="bg-surface-dark text-fg-inverse focus-inverse">
      {/* Service strip (3:154): on every page, home included. */}
      <section aria-label={t("highlights")} className="bg-surface-dark-2">
        <ul className="mx-auto grid max-w-page gap-5 px-gutter py-7 md:grid-cols-2 lg:flex lg:justify-between">
          {highlights.map((h) => (
            <li key={h.title} className="flex items-center gap-3">
              <span className="flex size-10.5 shrink-0 items-center justify-center rounded-lg bg-brand-primary text-brand-on-primary">
                <h.Icon size={22} />
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-body font-semibold">{h.title}</span>
                {h.text ? (
                  <span className="text-caption text-fg-inverse-subtle">{h.text}</span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <div className="mx-auto grid max-w-page gap-8 px-gutter py-12 md:grid-cols-2 lg:flex lg:items-start">
        <div className="flex flex-col gap-3.5 lg:w-80 lg:shrink-0">
          {/* Logo slot (17:5194): 200x48, the logo at its own size. */}
          <span className="flex h-12 items-center">
            <Logo logo={logo} name={name} surface="dark" loading="lazy" />
          </span>
          {about ? <p className="text-body text-fg-inverse-subtle">{about}</p> : null}
          <address className="flex flex-col gap-3 text-body not-italic">
            {s?.hotline ? (
              <a
                href={`tel:${s.hotline.replace(/[^\d+]/g, "")}`}
                className={cx(contact, "flex items-center gap-2 max-lg:min-h-11")}
              >
                <IconPhone size={16} className="text-brand-highlight" />
                <span className="sr-only">{t("phone")}: </span>
                {s.hotline}
              </a>
            ) : null}
            {email ? (
              <a
                href={`mailto:${email}`}
                className={cx(contact, "flex items-center gap-2 max-lg:min-h-11")}
              >
                <IconMail size={16} className="text-brand-highlight" />
                <span className="sr-only">{t("email")}: </span>
                {email}
              </a>
            ) : null}
            {address ? (
              <span className="flex items-start gap-2 max-lg:items-center">
                <IconMapPin size={16} className="mt-0.5 text-brand-highlight max-lg:mt-0" />
                <span className="sr-only">{t("address")}: </span>
                {s?.address?.maps_url ? (
                  <a href={s.address.maps_url} rel="noopener" className={cx(contact, tall)}>
                    {address}
                  </a>
                ) : (
                  address
                )}
              </span>
            ) : null}
          </address>
          {social.length ? (
            // Gap 10 as in Figma; 12 below lg so the 44 px tap areas of the 34 px buttons stay apart.
            <ul aria-label={t("follow")} className="flex flex-wrap gap-2.5 max-lg:gap-3">
              {social.map((k) => (
                <li key={k}>
                  <a
                    href={s!.social![k]}
                    rel="noopener me"
                    aria-label={SOCIAL_NAMES[k][0]}
                    className="tap-target flex size-8.5 items-center justify-center rounded-full border border-line-strong bg-surface-dark-2 text-caption font-semibold text-fg-inverse hover:bg-surface-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
                  >
                    <span aria-hidden="true">{SOCIAL_NAMES[k][1]}</span>
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
          {columns && hours.length ? (
            <div className="mt-2">
              <h3 className="text-body font-semibold">{t("hours")}</h3>
              <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-caption text-fg-inverse-subtle">
                {hours.map((h) => (
                  <div key={h.from} className="contents">
                    <dt>{h.from === h.to ? days(h.from) : `${days(h.from)}–${days(h.to)}`}</dt>
                    <dd className="tabular-nums">
                      {h.closed ? t("closed") : formatHours(h.open!, h.close!, locale)}
                    </dd>
                  </div>
                ))}
              </dl>
              {pickL10n(s?.holiday_note, locale) ? (
                <p className="mt-1 text-caption text-fg-inverse-subtle">
                  {pickL10n(s?.holiday_note, locale)}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>

        {columns ? (
          columns.map((column, i) => (
            <Column key={`${column.title}-${i}`} title={column.title}>
              {column.links.map((item) => (
                <li key={`${item.href}-${item.label}`}>
                  <a href={href(item.href, locale)} className={cx(link, tall)}>
                    {item.label}
                  </a>
                </li>
              ))}
            </Column>
          ))
        ) : (
          <>
            <Column title={t("customerCare")}>
              {careLinks.map(([key, path]) => (
                <li key={key}>
                  <a href={href(path, locale)} className={cx(link, tall)}>
                    {t(key)}
                  </a>
                </li>
              ))}
              {hours.length ? (
                <li className="mt-2">
                  <h3 className="text-body font-semibold">{t("hours")}</h3>
                  {/* Day and time side by side: the day column is as wide as its longest label. */}
                  <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-caption text-fg-inverse-subtle">
                    {hours.map((h) => (
                      <div key={h.from} className="contents">
                        <dt>{h.from === h.to ? days(h.from) : `${days(h.from)}–${days(h.to)}`}</dt>
                        <dd className="tabular-nums">
                          {h.closed ? t("closed") : formatHours(h.open!, h.close!, locale)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {pickL10n(s?.holiday_note, locale) ? (
                    <p className="mt-1 text-caption text-fg-inverse-subtle">
                      {pickL10n(s?.holiday_note, locale)}
                    </p>
                  ) : null}
                </li>
              ) : null}
            </Column>

            <Column title={t("shop")}>
              {categories.map((c) => (
                <li key={c.id}>
                  <a href={href(c.path, locale)} className={cx(link, tall)}>
                    {c.name}
                  </a>
                </li>
              ))}
            </Column>

            {companyLinks.length ? (
              <Column title={t("company")}>
                {companyLinks.map(([key, path]) => (
                  <li key={key}>
                    <a href={href(path, locale)} className={cx(link, tall)}>
                      {t(key)}
                    </a>
                  </li>
                ))}
              </Column>
            ) : null}
          </>
        )}
      </div>

      {/* Bottom bar (3:273): the legal block takes the free width, the payment block its own. */}
      <div className="border-t border-line-strong">
        <div className="mx-auto flex max-w-page flex-col gap-4 px-gutter pt-5.5 pb-6.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-col gap-1.5 text-fg-inverse-subtle lg:flex-1">
            <p className="text-body leading-4 font-medium">
              {t("rights", { year, name: legalName })}
            </p>
            {legal.length ? (
              // Legal row (125:84): the ids a middle dot apart from lg up. Every id starts with
              // its dot, 24 px in all; the row is pulled left by as much and clipped, so a line
              // never starts with a dot when the ids wrap.
              <div className="overflow-hidden text-caption">
                <dl
                  aria-label={t("legal")}
                  className="flex flex-wrap gap-x-4 gap-y-1 lg:-ms-6 lg:gap-x-0"
                >
                  {legal.map(([key, value]) => (
                    <div key={key} className={cx("flex gap-1", dot)}>
                      <dt>{t(key)}:</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
            {cookieSettings ? (
              <CookieSettingsButton
                label={cookieSettings}
                className={cx(link, "tap-target self-start text-caption")}
              />
            ) : null}
          </div>
          <div className="flex flex-col gap-2.5 lg:shrink-0 lg:items-end">
            <p
              className={cx(
                "text-micro font-semibold text-fg-inverse-subtle",
                // Never letter-spacing or capitals on Bangla text (design-system §4.3).
                locale === "en" && "tracking-label uppercase",
              )}
            >
              {t("weAccept")}
            </p>
            <ul className="flex flex-wrap gap-2 lg:justify-end">
              {marks.map((k) =>
                k === "mastercard" ? (
                  // Mark · Mastercard (3:285): 52x34, two 20 px discs that overlap by half.
                  <li
                    key={k}
                    className="flex h-8.5 w-13 items-center justify-center rounded-sm bg-surface-card"
                  >
                    <span className="sr-only">{MARKS[k][0]}</span>
                    {MASTERCARD_DISCS.map((disc) => (
                      <span
                        key={disc}
                        aria-hidden="true"
                        className={cx("size-5 rounded-full", disc)}
                      />
                    ))}
                  </li>
                ) : (
                  <li key={k} className={cx(mark, MARKS[k][1])}>
                    {MARKS[k][0]}
                  </li>
                ),
              )}
              <li className={plainMark}>
                <span aria-hidden="true">{t("codMark")}</span>
                <span className="sr-only">{t("cod")}</span>
              </li>
              {showroomPay ? <li className={plainMark}>{t("payAtShowroom")}</li> : null}
            </ul>
            {gateway ? (
              // Secured by (238:10899): 13 px tall, the icon's height.
              <p className="flex items-center gap-1.5 text-micro leading-none font-normal text-fg-inverse-subtle">
                <IconLock size={13} />
                {t("securedBy", { gateway })}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </footer>
  );
}
