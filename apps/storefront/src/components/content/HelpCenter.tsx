import { ButtonLink, cx } from "@technova/ui";
import {
  IconCard,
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
import { contentPaths, type ContentSlug } from "../../lib/content.ts";
import { routes } from "../../lib/routes.ts";
import { FaqList } from "./FaqList.tsx";

// Help Center (252:57421 desktop, 138:1843 mobile). The dark hero is the desktop frame only.
// A card is shown only when its page or feature exists for this client: `pages` lists the
// client's content pages. Figma's "Offers & Points" and "Live chat" cards come back when those
// features ship (#928 C-D27). Contact actions use the shop's phone and email from settings.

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
      <span className="flex size-help-tile items-center justify-center rounded-lg bg-brand-primary-soft text-brand-primary">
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
      <span className="flex size-help-tile items-center justify-center rounded-lg bg-brand-primary-soft text-brand-primary">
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
  pages,
  packageBuilder,
}: {
  locale: Locale;
  query: string;
  items: HelpFaqItem[];
  hotline?: string | undefined;
  hours?: string | undefined;
  email?: string | undefined;
  /** The client's content pages that exist in this locale (`hasContentPage`). */
  pages: readonly ContentSlug[];
  packageBuilder: boolean;
}) {
  const t = await getTranslations({ locale, namespace: "helpCenter" });
  const to = (path: string) => localePath(path, locale);
  const tel = hotline ? `tel:${hotline.replace(/[^\d+]/g, "")}` : undefined;
  /** The page's link, or undefined when this client has no such page. */
  const page = (slug: ContentSlug) => (pages.includes(slug) ? to(contentPaths[slug]) : undefined);
  const delivery = page("delivery");
  const warranty = page("warranty");
  const howToBuy = page("how-to-buy");
  const contact = page("contact");
  const faq = page("faq");
  const shown = <T extends { href: string | undefined }>(topics: T[]) =>
    topics.filter((topic): topic is T & { href: string } => !!topic.href);

  const mobile = shown([
    { href: delivery, title: t("deliveryShort"), icon: IconTruck },
    { href: warranty, title: t("returnsShort"), icon: IconRefresh },
    { href: warranty, title: t("warrantyShort"), icon: IconShield },
    { href: howToBuy, title: t("payments"), icon: IconCard },
    { href: to(routes.trackOrder), title: t("ordersShort"), icon: IconPackage },
    { href: to(routes.login), title: t("accountShort"), icon: IconUser },
  ]);
  const desktop = shown([
    { href: delivery, title: t("orders"), text: t("ordersText"), icon: IconTruck },
    { href: howToBuy, title: t("payments"), text: t("paymentsText"), icon: IconCard },
    { href: warranty, title: t("returns"), text: t("returnsText"), icon: IconRefresh },
    { href: warranty, title: t("warranty"), text: t("warrantyText"), icon: IconShield },
    { href: to(routes.login), title: t("account"), text: t("accountText"), icon: IconUser },
    {
      href: packageBuilder ? to(routes.builder) : undefined,
      title: t("builder"),
      text: t("builderText"),
      icon: IconWrench,
    },
    { href: contact, title: t("corporate"), text: t("corporateText"), icon: IconMail },
  ]);

  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-page flex-col gap-8 px-gutter pt-6 pb-16 md:gap-10 md:pt-8"
    >
      <section
        data-testid="help-hero"
        className="flex flex-col md:h-help-hero md:items-center md:justify-center md:gap-5 md:rounded-2xl md:bg-surface-dark md:px-8"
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
            className="flex h-help-search items-center gap-2 rounded-xl border border-line-default bg-surface-card px-4 md:border-0"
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
          {faq ? (
            <a
              href={faq}
              className="tap-target rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              {t("faqTitle")}
            </a>
          ) : (
            t("faqTitle")
          )}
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
        {email ? (
          <ContactCard
            icon={IconMail}
            title={t("email")}
            text={email}
            href={`mailto:${email}`}
            action={t("sendEmail")}
          />
        ) : null}
        {warranty ? (
          <ContactCard
            icon={IconWrench}
            title={t("service")}
            text={t("serviceText")}
            href={warranty}
            action={t("serviceAction")}
          />
        ) : null}
      </div>

      {contact || tel ? (
        <section className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-5 lg:hidden">
          <h2 className="text-h3 text-fg-primary">{t("stillNeed")}</h2>
          {contact ? (
            <ButtonLink href={contact} variant="primary" size="md" block>
              {t("contactForm")}
            </ButtonLink>
          ) : null}
          {tel ? (
            <ButtonLink href={tel} variant="secondary" size="md" block>
              {hotline ? `${t("callNow")} ${hotline}` : t("callNow")}
            </ButtonLink>
          ) : null}
        </section>
      ) : null}
    </main>
  );
}
