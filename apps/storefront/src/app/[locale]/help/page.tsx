import type { Locale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import { HelpCenter } from "../../../components/content/HelpCenter.tsx";
import { contentRoute } from "../../../components/content/ContentPage.tsx";
import { localePath } from "../../../i18n/alternates.ts";
import { contentValues, getContentDoc, renderFaq } from "../../../lib/content.ts";
import { routes } from "../../../lib/routes.ts";
import { site } from "../../../lib/site.ts";

// Help Center (252:57421). Metadata still comes from the client's help Markdown.
// The visible page is the search, topic cards and the real FAQ, filtered by ?q=.

const { generateMetadata } = contentRoute("help");

export { generateMetadata };

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string | string[] }>;
};

function queryOf(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw ?? "").replace(/\s+/g, " ").trim();
}

/** Keep a question when every word of the query is in the question or its answer. */
function matches(question: string, answerHtml: string, words: string[]): boolean {
  if (!words.length) return true;
  const hay = `${question} ${answerHtml.replace(/<[^>]+>/g, " ")}`.toLowerCase();
  return words.every((word) => hay.includes(word));
}

export default async function HelpPage({ params, searchParams }: Props) {
  const [{ locale: raw }, sp] = await Promise.all([params, searchParams]);
  const locale = raw as Locale;
  if (!getContentDoc("help", locale)) {
    if (locale !== "en" && getContentDoc("help", "en")) {
      permanentRedirect(localePath(routes.help, "en"));
    }
    notFound();
  }
  setRequestLocale(locale);

  const query = queryOf(sp.q);
  const words = query.toLowerCase().split(" ").filter(Boolean);
  const { values, settings } = await contentValues(locale);
  const faqDoc = getContentDoc("faq", locale) ?? getContentDoc("faq", "en");
  const faq = faqDoc ? renderFaq(faqDoc, values) : { groups: [] };
  const items = faq.groups
    .flatMap((group) => group.items)
    .filter((item) => matches(item.question, item.answerHtml, words));

  return (
    <HelpCenter
      locale={locale}
      query={query}
      items={items}
      hotline={settings?.hotline}
      hours={values.hours}
      email={settings?.emails?.info ?? settings?.emails?.support}
      packageBuilder={site.features.packageBuilder}
    />
  );
}
