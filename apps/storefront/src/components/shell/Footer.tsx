import { cx, Logo, type LogoSet } from "@technova/ui";
import {
  IconHeadset,
  IconMail,
  IconMapPin,
  IconPhone,
  IconShield,
  IconTruck,
  IconWrench,
} from "@technova/ui/icons";
import type { Locale } from "next-intl";
import type { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { href, type CategoryNode } from "../../lib/catalog/categories.ts";
import { CookieSettingsButton } from "../consent/Consent.tsx";
import {
  addressLine,
  ownL10n,
  pickL10n,
  type BusinessSettings,
  type ServiceHighlight,
  type Weekday,
} from "../../lib/data/settings.ts";
import { hasContentPage } from "../../lib/content.ts";
import { routes } from "../../lib/routes.ts";

export type FooterT = Awaited<ReturnType<typeof getTranslations<"footer">>>;
export type DaysT = Awaited<ReturnType<typeof getTranslations<"days">>>;

// Below lg the links are 44 px tall rows (issue 761); the desktop footer keeps its text links.
const tall = "max-lg:flex max-lg:min-h-11 max-lg:items-center";
const link =
  "rounded-xs text-body text-fg-inverse/75 hover:text-fg-inverse hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

const SOCIAL = ["facebook", "youtube", "instagram", "tiktok", "linkedin"] as const;
const SOCIAL_NAMES: Record<(typeof SOCIAL)[number], string> = {
  facebook: "Facebook",
  youtube: "YouTube",
  instagram: "Instagram",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
};

function Column({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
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
}

/**
 * Footer / Desktop (3:153 in T-01 198:386), single column on phones. Every business detail comes
 * from admin settings and is hidden when empty. Payment marks: COD and pay at showroom only at
 * launch (online gateways are off), as text: no third-party logos without official files.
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
}: FooterProps) {
  const icons = {
    delivery: <IconTruck size={20} />,
    warranty: <IconShield size={20} />,
    installation: <IconWrench size={20} />,
    support: <IconHeadset size={20} />,
  };
  // The store edits these claims in settings; default copy only until settings carry them.
  const source: ServiceHighlight[] = s?.highlights?.length
    ? s.highlights
    : (["delivery", "warranty", "installation", "support"] as const).map((kind) => ({
        kind,
        title: { [locale]: t(`${kind === "installation" ? "install" : kind}Title`) },
        text: { [locale]: t(`${kind === "installation" ? "install" : kind}Text`) },
      }));
  const highlights = source
    // Installation wording only for clients that install (features.installation).
    .filter((h) => installation || h.kind !== "installation")
    .map((h) => ({
      icon: icons[h.kind ?? "support"],
      title: pickL10n(h.title, locale) ?? "",
      text: pickL10n(h.text, locale),
    }))
    .filter((h) => h.title);
  const address = s ? addressLine(s, locale) : undefined;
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
  const hours = s?.opening_hours ?? [];
  // Info pages: a client without the page's text gets no link (lib/content.ts).
  const careLinks = (
    [
      ["trackOrder", routes.trackOrder, "track-order"],
      ["howToBuy", routes.howToBuy, "how-to-buy"],
      ["delivery", routes.delivery, "delivery"],
      ["warranty", routes.warranty, "warranty"],
    ] as const
  ).filter(([, , slug]) => hasContentPage(slug, locale));
  const companyLinks = (
    [
      ["about", routes.about, "about"],
      ["contact", routes.contact, "contact"],
      ["terms", routes.terms, "terms"],
      ["privacy", routes.privacy, "privacy"],
    ] as const
  ).filter(([, , slug]) => hasContentPage(slug, locale));

  return (
    <footer className="bg-surface-dark text-fg-inverse">
      <section aria-label={t("highlights")} className="bg-surface-dark-2">
        <ul className="mx-auto grid max-w-page gap-5 px-gutter py-7 md:grid-cols-2 lg:grid-cols-4">
          {highlights.map((h) => (
            <li key={h.title} className="flex items-center gap-3">
              <span className="flex size-10.5 shrink-0 items-center justify-center rounded-lg bg-brand-primary text-brand-on-primary">
                {h.icon}
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-body font-semibold">{h.title}</span>
                {h.text ? <span className="text-caption text-fg-inverse/75">{h.text}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <div className="mx-auto grid max-w-page gap-8 px-gutter py-12 md:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col gap-3.5">
          <Logo logo={logo} name={name} surface="dark" height={40} loading="lazy" />
          {ownL10n(s?.tagline, locale) ? (
            <p className="text-body text-fg-inverse/75">{ownL10n(s?.tagline, locale)}</p>
          ) : null}
          <address className="flex flex-col gap-3 text-body not-italic">
            {s?.hotline ? (
              <a
                href={`tel:${s.hotline.replace(/[^\d+]/g, "")}`}
                className={cx(link, "flex items-center gap-2 text-fg-inverse max-lg:min-h-11")}
              >
                <IconPhone size={16} />
                <span className="sr-only">{t("phone")}: </span>
                {s.hotline}
              </a>
            ) : null}
            {email ? (
              <a
                href={`mailto:${email}`}
                className={cx(link, "flex items-center gap-2 text-fg-inverse max-lg:min-h-11")}
              >
                <IconMail size={16} />
                <span className="sr-only">{t("email")}: </span>
                {email}
              </a>
            ) : null}
            {address ? (
              <span className="flex items-start gap-2 max-lg:items-center">
                <IconMapPin size={16} className="mt-0.5 max-lg:mt-0" />
                <span className="sr-only">{t("address")}: </span>
                {s?.address?.maps_url ? (
                  <a
                    href={s.address.maps_url}
                    rel="noopener"
                    className={cx(link, tall, "text-fg-inverse")}
                  >
                    {address}
                  </a>
                ) : (
                  address
                )}
              </span>
            ) : null}
          </address>
          {social.length ? (
            <ul aria-label={t("follow")} className="flex flex-wrap gap-2.5">
              {social.map((k) => (
                <li key={k}>
                  <a
                    href={s!.social![k]}
                    rel="noopener me"
                    className={cx(link, tall, "text-fg-inverse max-lg:min-w-11")}
                  >
                    {SOCIAL_NAMES[k]}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <Column title={t("shop")}>
          {categories.map((c) => (
            <li key={c.id}>
              <a href={href(c.path, locale)} className={cx(link, tall)}>
                {c.name}
              </a>
            </li>
          ))}
        </Column>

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
              <dl className="mt-1 grid grid-cols-2 gap-x-3 text-caption text-fg-inverse/75">
                {hours.map((h) => (
                  <div key={h.day} className="contents">
                    <dt>{days(h.day as Weekday)}</dt>
                    <dd className="tabular-nums">
                      {h.closed ? t("closed") : `${h.open ?? ""}–${h.close ?? ""}`}
                    </dd>
                  </div>
                ))}
              </dl>
              {pickL10n(s?.holiday_note, locale) ? (
                <p className="mt-1 text-caption text-fg-inverse/75">
                  {pickL10n(s?.holiday_note, locale)}
                </p>
              ) : null}
            </li>
          ) : null}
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
      </div>

      <div className="border-t border-line-strong">
        <div className="mx-auto flex max-w-page flex-col gap-4 px-gutter pt-5.5 pb-6.5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-col gap-1.5 text-fg-inverse/75">
            <p className="text-body font-medium">{t("rights", { year, name: legalName })}</p>
            {legal.length ? (
              <dl aria-label={t("legal")} className="flex flex-wrap gap-x-4 gap-y-1 text-caption">
                {legal.map(([key, value]) => (
                  <div key={key} className="flex gap-1">
                    <dt>{t(key)}:</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {cookieSettings ? (
              <CookieSettingsButton
                label={cookieSettings}
                className={cx(link, "tap-target self-start text-caption")}
              />
            ) : null}
          </div>
          <div className="flex flex-col gap-2.5 lg:items-end">
            <p className="text-caption font-semibold tracking-wide text-fg-inverse/75 uppercase">
              {t("weAccept")}
            </p>
            <ul className="flex flex-wrap gap-2">
              {(["cod", "payAtShowroom"] as const).map((k) => (
                <li
                  key={k}
                  className="rounded-sm bg-surface-card px-3 py-2 text-caption font-semibold text-fg-primary"
                >
                  {t(k)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </footer>
  );
}
