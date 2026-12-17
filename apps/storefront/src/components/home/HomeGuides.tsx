import { formatNumber, SectionTitle } from "@technova/ui";
import type { Locale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { href } from "../../lib/catalog/categories.ts";
import { newestGuides, type GuideCard } from "../../lib/cms/present.ts";
import type { GuideType } from "../../lib/cms/types.ts";
import { guideCatalogue } from "../../lib/data/cms.ts";
import { routes } from "../../lib/routes.ts";
import { GuideImage } from "../guides/GuideImage.tsx";

// Three latest guides on the home page (issue 145). Omitted when the CMS is off
// or this language has no published post. About and FAQ stay in the Markdown files.

const CARD_SIZES = "(min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw";

export async function HomeGuides({ locale }: { locale: Locale }) {
  const code = locale === "bn" ? "bn" : "en";
  const cards = newestGuides(await guideCatalogue(), code, 3);
  if (cards.length === 0) return null;
  const t = await getTranslations("guides");
  const tHome = await getTranslations("home");
  const labels = typeLabels(t);
  return (
    <section id="home-guides" aria-labelledby="home-guides-title" className="flex flex-col gap-4">
      <SectionTitle
        id="home-guides-title"
        title={t("title")}
        link={{ href: href(routes.guides, locale), label: tHome("viewAll") }}
      />
      <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <li key={card.slug}>
            <GuideTeaser
              locale={locale}
              card={card}
              typeLabel={labels[card.type]}
              minutes={t("minutes", { n: formatNumber(card.minutes) })}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function GuideTeaser({
  locale,
  card,
  typeLabel,
  minutes,
}: {
  locale: Locale;
  card: GuideCard;
  typeLabel: string;
  minutes: string;
}) {
  return (
    <article className="h-full">
      <a
        href={href(card.path, locale)}
        className="flex h-full flex-col gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <GuideImage image={card.image} sizes={CARD_SIZES} />
        <p className="flex flex-wrap items-center gap-2 text-caption text-fg-secondary">
          <span className="rounded-full bg-brand-primary-soft px-2.5 py-1 font-semibold text-brand-primary-text">
            {typeLabel}
          </span>
          {card.minutes > 0 ? <span>{minutes}</span> : null}
        </p>
        <h3 className="text-h4 text-fg-primary">{card.title}</h3>
      </a>
    </article>
  );
}

function typeLabels(
  t: Awaited<ReturnType<typeof getTranslations<"guides">>>,
): Record<GuideType, string> {
  return {
    "buying-guide": t("typeBuyingGuide"),
    comparison: t("typeComparison"),
    review: t("typeReview"),
    "how-to": t("typeHowTo"),
    "tech-news": t("typeTechNews"),
    deals: t("typeDeals"),
    methodology: t("typeMethodology"),
  };
}
