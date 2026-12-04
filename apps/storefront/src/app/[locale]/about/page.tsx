import { ButtonLink } from "@technova/ui";
import { IconCard, IconHome, IconShield, IconTruck, type IconProps } from "@technova/ui/icons";
import type { Locale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import type { ComponentType } from "react";
import { contentRoute } from "../../../components/content/ContentPage.tsx";
import { localePath } from "../../../i18n/alternates.ts";
import { fillMarkdown } from "../../../lib/content-doc.ts";
import { contentValues, getContentDoc } from "../../../lib/content.ts";
import { routes } from "../../../lib/routes.ts";

// About (252:57897). The hero grows with the headline so the line is never clipped.
// Figures in the frame ("1,200+", "6+", a rating) are sample placeholders, so the stat
// cards use the shop's city and the facts in the client's about text.

const { generateMetadata } = contentRoute("about");

export { generateMetadata };

type IconType = ComponentType<IconProps>;

const POINT_ICONS: IconType[] = [IconHome, IconTruck, IconCard, IconShield];

function aboutParts(markdown: string): {
  intro: string;
  points: { title: string; text: string }[];
} {
  const intro: string[] = [];
  const points: { title: string; text: string }[] = [];
  let mode: "intro" | "rest" = "intro";
  for (const raw of markdown.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("# ")) continue;
    if (line.startsWith("## ")) {
      mode = "rest";
      continue;
    }
    if (mode === "intro") {
      if (!line) {
        if (intro.length) mode = "rest";
        continue;
      }
      intro.push(line);
      continue;
    }
    if (!line.startsWith("- ") || points.length >= 4) continue;
    const clean = line
      .slice(2)
      .replace(/\*\*/g, "")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .trim();
    const split = clean.match(/^(.+?[.।])\s+([\s\S]+)$/);
    points.push(split ? { title: split[1]!, text: split[2]! } : { title: clean, text: "" });
  }
  return { intro: intro.join(" "), points };
}

export default async function AboutPage({ params }: { params: Promise<{ locale: string }> }) {
  const locale = (await params).locale as Locale;
  if (!getContentDoc("about", locale)) {
    if (locale !== "en" && getContentDoc("about", "en")) {
      permanentRedirect(localePath(routes.about, "en"));
    }
    notFound();
  }
  setRequestLocale(locale);
  const [{ values, settings }, t, tFooter] = await Promise.all([
    contentValues(locale),
    getTranslations({ locale, namespace: "aboutPage" }),
    getTranslations({ locale, namespace: "footer" }),
  ]);
  const doc = getContentDoc("about", locale)!;
  const { intro, points } = aboutParts(fillMarkdown(doc.body, values));
  const city =
    settings?.address?.[locale === "bn" ? "bn" : "en"]?.city || settings?.address?.en?.city;
  const stats = [
    { value: city, label: t("showroom") },
    { value: t("deliveryValue"), label: t("delivery") },
    { value: t("warrantyValue"), label: t("warranty") },
    { value: t("installationValue"), label: t("installation") },
  ];

  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-page flex-col gap-8 px-gutter pt-6 pb-16 md:gap-10 md:pt-8"
    >
      <section
        data-testid="about-hero"
        className="flex min-h-about flex-col justify-center gap-3 rounded-2xl bg-brand-primary px-6 py-8 text-brand-on-primary md:px-10"
      >
        <p className="text-caption">{doc.title}</p>
        <h1 className="max-w-full text-display break-words">{t("headline")}</h1>
        {intro ? <p className="max-w-3xl text-body-lg">{intro}</p> : null}
      </section>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4 lg:gap-6">
        {stats.map((stat) =>
          stat.value ? (
            <article
              key={stat.label}
              className="flex flex-col gap-1 rounded-card border border-line-default bg-surface-card p-5"
            >
              <p className="text-h2 text-fg-primary">{stat.value}</p>
              <p className="text-body text-fg-secondary">{stat.label}</p>
            </article>
          ) : null,
        )}
      </div>

      <div className="grid gap-8 lg:grid-cols-2 lg:gap-10">
        <section className="flex flex-col gap-3">
          <h2 className="text-h2 text-fg-primary">{t("story")}</h2>
          {intro ? <p className="text-body-lg text-fg-secondary">{intro}</p> : null}
        </section>
        <dl className="flex flex-col gap-4">
          {[
            [tFooter("address"), values["address.full"]],
            [tFooter("phone"), values["contact.hotline"]],
            [tFooter("hours"), values.hours],
          ].map(([label, value]) =>
            value ? (
              <div key={label} className="flex flex-col gap-1 border-b border-line-default pb-4">
                <dt className="text-caption text-fg-muted">{label}</dt>
                <dd className="text-body text-fg-primary">{value}</dd>
              </div>
            ) : null,
          )}
        </dl>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6">
        {points.map((point, i) => {
          const Icon = POINT_ICONS[i] ?? IconShield;
          return (
            <article
              key={point.title}
              className="flex flex-col gap-3 rounded-card border border-line-default bg-surface-card p-5"
            >
              <span className="flex size-tile items-center justify-center rounded-lg bg-brand-primary-soft text-brand-primary">
                <Icon size={20} />
              </span>
              <h3 className="text-h3 text-fg-primary">{point.title}</h3>
              {point.text ? <p className="text-body text-fg-secondary">{point.text}</p> : null}
            </article>
          );
        })}
      </div>

      <section className="flex flex-col gap-4 rounded-card border border-line-default bg-surface-card p-5 sm:flex-row sm:items-center sm:justify-between md:p-6">
        <div className="flex flex-col gap-1">
          <h2 className="text-h3 text-fg-primary">{t("joinTitle")}</h2>
          <p className="text-body text-fg-secondary">{t("joinText")}</p>
        </div>
        <ButtonLink href={localePath(routes.contact, locale)} variant="primary" size="md">
          {t("joinAction")}
        </ButtonLink>
      </section>
    </main>
  );
}
