import { ButtonLink, cx } from "@technova/ui";
import {
  IconCard,
  IconChat,
  IconGift,
  IconMail,
  IconPackage,
  IconPhone,
  IconRefresh,
  IconSearch,
  IconShield,
  IconTruck,
  IconUser,
  IconWrench,
  type IconProps,
} from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ComponentType } from "react";
import { localePath } from "../../i18n/alternates.ts";
import { routes } from "../../lib/routes.ts";
import { FaqList } from "./FaqList.tsx";

// Help Center (252:57421 desktop, 138:1843 mobile). The dark hero is the desktop frame only.
// Topic cards link to real pages. Contact actions use the shop's phone and email from settings.

type IconType = ComponentType<IconProps>;

export interface HelpFaqItem {
  question: string;
  answerHtml: string;
}

const linkFocus =
  "rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring";

function TopicLink({
  href,
  title,
  text,
  icon: Icon,
}: {
  href: string;
  title: string;
  text?: string;
  icon: IconType;
}) {
  return (
    <a
      href={href}
      className={cx(
        "flex flex-col gap-3 border border-line-default bg-surface-card p-4 lg:p-5",
        linkFocus,
      )}
    >
      <span className="flex size-tile items-center justify-center rounded-lg bg-brand-primary-soft text-brand-primary">
        <Icon size={20} />
      </span>
      <span className="text-h3 text-fg-primary">{title}</span>
      {text ? <span className="text-body text-fg-secondary">{text}</span> : null}
    </a>
  );
}

function ContactCard({
  icon: Icon,
  title,
  text,
  href,
  action,
}: {
  icon: IconType;
  title: string;
  text?: string;
  href: string;
  action: string;
}) {
  return (
    <article className="flex h-full flex-col gap-3 rounded-card border border-line-default bg-surface-card p-5">
      <span className="flex size-tile items-center justify-center rounded-lg bg-brand-primary-soft text-brand-primary">
        <Icon size={20} />
      </span>
      <h3 className="text-h3 text-fg-primary">{title}</h3>
      {text ? <p className="text-body text-fg-secondary">{text}</p> : null}
      <ButtonLink href={href} variant="secondary" size="md" className="mt-auto">
        {action}
      </ButtonLink>
    </article>
  );
}

export async function HelpCenter({
  locale,
  query,
  items,
  hotline,
  hours,
  email,
  packageBuilder,
}: {
  locale: Locale;
  query: string;
  items: HelpFaqItem[];
  hotline?: string | undefined;
  hours?: string | undefined;
  email?: string | undefined;
  packageBuilder: boolean;
}) {
  const t = await getTranslations({ locale, namespace: "helpCenter" });
  const to = (path: string) => localePath(path, locale);
  const tel = hotline ? `tel:${hotline.replace(/[^\d+]/g, "")}` : undefined;
  const builder = packageBuilder ? routes.builder : routes.contact;

  const mobile = [
    { href: to(routes.delivery), title: t("deliveryShort"), icon: IconTruck },
    { href: to(routes.warranty), title: t("returnsShort"), icon: IconRefresh },
    { href: to(routes.warranty), title: t("warrantyShort"), icon: IconShield },
    { href: to(routes.howToBuy), title: t("payments"), icon: IconCard },
    { href: to(routes.trackOrder), title: t("ordersShort"), icon: IconPackage },
    { href: to(routes.login), title: t("accountShort"), icon: IconUser },
  ];
  const desktop = [
    { href: to(routes.delivery), title: t("orders"), text: t("ordersText"), icon: IconTruck },
    { href: to(routes.howToBuy), title: t("payments"), text: t("paymentsText"), icon: IconCard },
    { href: to(routes.warranty), title: t("returns"), text: t("returnsText"), icon: IconRefresh },
    { href: to(routes.warranty), title: t("warranty"), text: t("warrantyText"), icon: IconShield },
    { href: to(routes.login), title: t("account"), text: t("accountText"), icon: IconUser },
    { href: to(builder), title: t("builder"), text: t("builderText"), icon: IconWrench },
    { href: to(routes.contact), title: t("corporate"), text: t("corporateText"), icon: IconMail },
    { href: to(routes.contact), title: t("offers"), text: t("offersText"), icon: IconGift },
  ];

  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-page flex-col gap-8 px-gutter pt-6 pb-16 md:gap-10 md:pt-8"
    >
      <section
        data-testid="help-hero"
        className="flex flex-col md:h-hero md:items-center md:justify-center md:gap-5 md:rounded-2xl md:bg-surface-dark md:px-8"
      >
        <h1 className="text-center text-display text-fg-primary max-md:sr-only md:text-fg-inverse">
          {t("title")}
        </h1>
        <form
          role="search"
          aria-label={t("searchLabel")}
          method="get"
          action={to(routes.help)}
          className="w-full md:max-w-help"
        >
          <label htmlFor="help-search" className="sr-only">
            {t("searchLabel")}
          </label>
          <div
            data-testid="help-search"
            className="flex h-search items-center gap-2 rounded-xl border border-line-default bg-surface-card px-4 md:border-0"
          >
            <IconSearch size={20} className="text-fg-muted" />
            <input
              id="help-search"
              type="search"
              name="q"
              defaultValue={query}
              placeholder={t("searchPlaceholder")}
              className="h-full min-w-0 flex-1 bg-transparent text-body text-fg-primary outline-none placeholder:text-fg-muted"
            />
          </div>
        </form>
      </section>

      <div data-testid="help-topics-mobile" className="grid grid-cols-2 gap-3 lg:hidden">
        {mobile.map((topic) => (
          <TopicLink key={topic.title} {...topic} />
        ))}
      </div>
      <div data-testid="help-topics" className="hidden lg:grid lg:grid-cols-4 lg:gap-6">
        {desktop.map((topic) => (
          <TopicLink key={topic.title} {...topic} />
        ))}
      </div>

      <section className="flex flex-col gap-4">
        <h2 className="text-h2 text-fg-primary">
          <a
            href={to(routes.faq)}
            className="rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
          >
            {t("faqTitle")}
          </a>
        </h2>
        {items.length ? (
          <FaqList flat groups={[{ title: "", items }]} />
        ) : (
          <p className="text-body text-fg-secondary">{t("noMatches")}</p>
        )}
      </section>

      <div data-testid="help-contact" className="hidden lg:grid lg:grid-cols-4 lg:gap-6">
        {tel && hotline ? (
          <ContactCard
            icon={IconPhone}
            title={t("call")}
            text={[hotline, hours].filter(Boolean).join(" · ")}
            href={tel}
            action={t("callNow")}
          />
        ) : null}
        <ContactCard
          icon={IconChat}
          title={t("liveChat")}
          text={t("liveChatText")}
          href={to(routes.contact)}
          action={t("contactForm")}
        />
        {email ? (
          <ContactCard
            icon={IconMail}
            title={t("email")}
            text={email}
            href={`mailto:${email}`}
            action={t("sendEmail")}
          />
        ) : null}
        <ContactCard
          icon={IconWrench}
          title={t("service")}
          text={t("serviceText")}
          href={to(routes.warranty)}
          action={t("serviceAction")}
        />
      </div>

      <section className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-5 lg:hidden">
        <h2 className="text-h3 text-fg-primary">{t("stillNeed")}</h2>
        <ButtonLink href={to(routes.contact)} variant="primary" size="md" block>
          {t("contactForm")}
        </ButtonLink>
        {tel ? (
          <ButtonLink href={tel} variant="secondary" size="md" block>
            {hotline ? `${t("callNow")} ${hotline}` : t("callNow")}
          </ButtonLink>
        ) : null}
      </section>
    </main>
  );
}
